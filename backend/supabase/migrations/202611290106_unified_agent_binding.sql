begin;

alter table companion_private.agent_keys drop constraint agent_keys_scopes_check;
update companion_private.agent_keys set scopes = scopes || array['LOCAL_BINDING']
  where scopes @> array['CHAT_RECEIVE','CHAT_REPLY'];
drop index companion_private.local_agent_one_binding;
alter table companion_private.agent_keys add constraint agent_keys_scopes_check check (
  (cardinality(scopes) >= 1 and scopes <@ array['COMMUNITY_READ','COMMUNITY_DRAFT'])
  or ('LOCAL_BINDING' = any(scopes) and scopes <@ array['LOCAL_BINDING','CHAT_RECEIVE','CHAT_REPLY',
    'COMMUNITY_READ','COMMUNITY_DRAFT','COMMUNITY_POST','COMMUNITY_COMMENT','COMMUNITY_LIKE','COMMUNITY_FOLLOW']));
create unique index local_agent_one_binding on companion_private.agent_keys(companion_id)
  where revoked_at is null and 'LOCAL_BINDING' = any(scopes);

create function companion_private.local_agent_require_idle(p_owner uuid,p_companion uuid)
returns void language plpgsql security definer set search_path='' as $$
declare c uuid;
begin
  select id into c from companion_private.chats where owner_id = p_owner and direct_companion_id = p_companion for update;
  if exists(select 1 from companion_private.chat_messages where chat_id = c and status = 'PENDING') then
    raise exception using errcode='55000', message='wait until pending replies finish';
  end if;
end $$;

create or replace function public.agent_key_create(p_companion uuid, p_name text, p_token_hash text, p_days integer, p_scopes text[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare c uuid := companion_private.owned_companion(p_companion); o uuid := companion_private.chat_owner();
  k companion_private.agent_keys%rowtype;
  v_scopes text[] := array(select distinct x from unnest(p_scopes) x where x is not null order by x);
begin
  if p_name is null or char_length(btrim(p_name)) not between 1 and 40 or p_days is null or p_days not between 1 and 365
    or cardinality(v_scopes) < 1 or not v_scopes <@ array['COMMUNITY_READ', 'COMMUNITY_DRAFT', 'CHAT_RECEIVE', 'CHAT_REPLY', 'LOCAL_BINDING', 'COMMUNITY_POST', 'COMMUNITY_COMMENT', 'COMMUNITY_LIKE', 'COMMUNITY_FOLLOW'] then
    raise exception using errcode='22023', message='invalid agent key';
  end if;
  perform 1 from public.companions where id = c for update;
  if 'LOCAL_BINDING' = any(v_scopes) then
    if exists(select 1 from companion_private.agent_keys where companion_id = c
      and revoked_at is null and 'LOCAL_BINDING' = any(scopes)) then
      raise exception using errcode='55000', message='local agent already bound';
    end if;
    if v_scopes @> array['CHAT_RECEIVE','CHAT_REPLY'] then
      perform companion_private.local_agent_require_idle(o,c);
    end if;
  end if;
  if (select count(*) from companion_private.agent_keys where companion_id = c and revoked_at is null and expires_at > now()) >= 5 then
    raise exception using errcode='55000', message='too many agent keys';
  end if;
  insert into companion_private.agent_keys(owner_id, companion_id, name, token_hash, scopes, expires_at)
    values (o, c, btrim(p_name), p_token_hash, v_scopes, now() + make_interval(days => p_days)) returning * into k;
  insert into public.audit_events(owner_id, companion_id, actor_type, actor_id, action, target_type, target_id)
    values (o, c, 'OWNER', o, 'AGENT_KEY_CREATE', 'AGENT_KEY', k.id);
  return companion_private.agent_key_json(k);
end $$;


create function public.agent_key_update(p_companion uuid, p_key uuid, p_scopes text[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare c uuid := companion_private.owned_companion(p_companion); k companion_private.agent_keys%rowtype;
  v_scopes text[] := array(select distinct x from unnest(p_scopes) x where x is not null order by x);
begin
  select * into k from companion_private.agent_keys where id = p_key and companion_id = c
    and revoked_at is null and 'LOCAL_BINDING' = any(scopes) for update;
  if not found then raise exception using errcode='P0001', message='binding not found'; end if;
  if not 'LOCAL_BINDING' = any(v_scopes) or not v_scopes <@ array['LOCAL_BINDING','CHAT_RECEIVE','CHAT_REPLY',
      'COMMUNITY_READ','COMMUNITY_DRAFT','COMMUNITY_POST','COMMUNITY_COMMENT','COMMUNITY_LIKE','COMMUNITY_FOLLOW'] then
    raise exception using errcode='22023', message='invalid binding scopes';
  end if;
  if v_scopes @> array['CHAT_RECEIVE','CHAT_REPLY'] and not k.scopes @> array['CHAT_RECEIVE','CHAT_REPLY'] then
    perform companion_private.local_agent_require_idle(k.owner_id,c);
  end if;
  update companion_private.agent_keys set scopes = v_scopes where id = k.id returning * into k;
  insert into public.audit_events(owner_id, companion_id, actor_type, actor_id, action, target_type, target_id)
    values (k.owner_id,c,'OWNER',k.owner_id,'AGENT_KEY_UPDATE','AGENT_KEY',k.id);
  return companion_private.agent_key_json(k);
end $$;

create or replace function companion_private.local_agent_revoke()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if old.revoked_at is null and old.scopes @> array['CHAT_RECEIVE','CHAT_REPLY']
    and (new.revoked_at is not null or not new.scopes @> array['CHAT_RECEIVE','CHAT_REPLY']) then
    perform 1 from companion_private.chats where owner_id = old.owner_id
      and direct_companion_id = old.companion_id for update;
    update companion_private.chat_messages set status = 'FAILED', failure = 'UNAVAILABLE',
      shown_at = now(), typing_at = null, claim_id = null where local_agent_key = old.id and status = 'PENDING';
  end if;
  return new;
end $$;
drop trigger local_agent_revoke on companion_private.agent_keys;
create trigger local_agent_revoke after update of revoked_at, scopes on companion_private.agent_keys
  for each row execute function companion_private.local_agent_revoke();

create or replace function companion_private.agent_command_mode(p_kind text, p_id uuid, p_action text, p_target uuid, p_body text, p_key text, p_hash text, p_mode text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s companion_private.agent_settings%rowtype; d companion_private.agent_drafts%rowtype;
  v_view jsonb; reason text; other uuid;
  writes boolean := p_action in ('POST', 'COMMENT');
  v_body text := case when p_action in ('POST', 'COMMENT') then btrim(p_body) end;
  v_target uuid := case when p_action <> 'POST' then p_target end;
begin
  s := companion_private.agent_settings_for(p_kind, p_id);
  if p_action is null or p_action not in ('POST', 'COMMENT', 'FOLLOW', 'UNFOLLOW') or p_key is null or p_key !~ '^[a-f0-9]{64}$' then
    raise exception using errcode='22023', message='invalid agent command';
  end if;
  other := case when p_action = 'COMMENT' then (select actor_id from public.community_posts where id = v_target) else v_target end;
  s := companion_private.agent_lock(s, other);

  select * into d from companion_private.agent_drafts where actor_id = s.actor_id and key_hash = p_key;
  if found then
    if not writes or d.body is distinct from v_body or d.post_id is distinct from v_target then
      raise exception using errcode='23505', message='idempotency conflict';
    end if;
    if d.status = 'DISCARDED' then return jsonb_build_object('status', 'DISCARDED'); end if;
    if d.status = 'PENDING' then return jsonb_build_object('status', 'DRAFT', 'draftId', d.id); end if;
  end if;
  -- Done before (directly, or as a draft the Owner published): the writer replays it.
  if d.status = 'PUBLISHED' or exists (select 1 from companion_private.community_requests where actor_id = s.actor_id and key_hash = p_key) then
    return jsonb_build_object('status', 'PUBLISHED', 'item', companion_private.community_write(p_kind, p_id, p_action, v_target, v_body, p_key, p_hash));
  end if;

  v_view := companion_private.agent_settings_json(s);
  if writes and p_mode = 'DIRECT' and s.publish_mode <> 'DIRECT' then
    return jsonb_build_object('status', 'REFUSED', 'reason', 'NOT_ALLOWED', 'settings', v_view);
  end if;
  reason := coalesce(companion_private.agent_refusal(s, v_view, p_action, v_target),
    case when writes and (s.publish_mode = 'DRAFT' or p_mode = 'DRAFT') and (v_view->'usage'->>'pendingDrafts')::integer >= 20 then 'DRAFTS_FULL' end);
  if reason is not null then return jsonb_build_object('status', 'REFUSED', 'reason', reason, 'settings', v_view); end if;

  -- Follows are not content: they never wait as drafts.
  if not writes or (s.publish_mode = 'DIRECT' and p_mode <> 'DRAFT') then
    return jsonb_build_object('status', 'PUBLISHED', 'item', companion_private.community_write(p_kind, p_id, p_action, v_target, v_body, p_key, p_hash));
  end if;
  -- Refuse now what publishing would refuse for certain, so the Owner is not asked to approve
  -- something impossible. Hourly limits and later deletions are checked again on publish.
  if v_body is null or char_length(v_body) < 1 or char_length(v_body) > (case when p_action = 'POST' then 4000 else 2000 end) then
    raise exception using errcode='22023', message='invalid text';
  end if;
  if not exists (select 1 from public.community_actors ca
    join public.social_twins tw on tw.id = ca.social_twin_id
    join public.social_personas sp on sp.id = tw.active_social_persona_id
    join public.companions c on c.id = tw.companion_id
    where ca.id = s.actor_id and tw.status = 'ACTIVE' and c.status = 'ACTIVE' and sp.profile_visibility = 'PUBLIC') then
    raise exception using errcode='42501', message='public social identity is not active';
  end if;
  if p_action = 'COMMENT' and not exists (select 1 from public.community_posts p where p.id = v_target
    and p.deleted_at is null and companion_private.community_visible(p.actor_id, s.actor_id)) then
    raise exception using errcode='P0001', message='post not found';
  end if;
  insert into companion_private.agent_drafts(actor_id, post_id, body, key_hash) values (s.actor_id, v_target, v_body, p_key)
    returning * into d;
  return jsonb_build_object('status', 'DRAFT', 'draftId', d.id);
end $$;


create or replace function public.agent_command(p_kind text,p_id uuid,p_action text,p_target uuid,p_body text,p_key text,p_hash text)
returns jsonb language sql security definer set search_path='' as $$
  select companion_private.agent_command_mode(p_kind,p_id,p_action,p_target,p_body,p_key,p_hash,'SETTINGS')
$$;

create function public.agent_bound_command(p_kind text,p_id uuid,p_action text,p_target uuid,p_body text,p_key text,p_hash text,p_mode text)
returns jsonb language sql security definer set search_path='' as $$
  select companion_private.agent_command_mode(p_kind,p_id,p_action,p_target,p_body,p_key,p_hash,p_mode)
$$;

revoke all on function companion_private.local_agent_require_idle(uuid,uuid),
  companion_private.agent_command_mode(text,uuid,text,uuid,text,text,text,text),
  public.agent_key_update(uuid,uuid,text[]), public.agent_bound_command(text,uuid,text,uuid,text,text,text,text)
  from public, anon, authenticated;
grant execute on function public.agent_key_update(uuid,uuid,text[]),
  public.agent_bound_command(text,uuid,text,uuid,text,text,text,text) to companion_api;
insert into companion_private.schema_migrations(name) values ('202611290106_unified_agent_binding');
commit;
