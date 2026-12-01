begin;

-- Dedicated private-chat bindings. Chat messages remain the durable queue.
alter table companion_private.agent_keys drop constraint agent_keys_scopes_check;
alter table companion_private.agent_keys add constraint agent_keys_scopes_check check (
  (cardinality(scopes) >= 1 and scopes <@ array['COMMUNITY_READ','COMMUNITY_DRAFT'])
  or scopes = array['CHAT_RECEIVE','CHAT_REPLY']);
create unique index local_agent_one_binding on companion_private.agent_keys(companion_id)
  where revoked_at is null and scopes @> array['CHAT_RECEIVE','CHAT_REPLY'];

alter table companion_private.chat_messages
  add column local_agent_key uuid,
  add column local_agent_input uuid,
  add column local_agent_result text;
create index local_agent_pending on companion_private.chat_messages(local_agent_key, created_at, id)
  where status = 'PENDING' and local_agent_key is not null;

create or replace function public.agent_key_create(p_companion uuid, p_name text, p_token_hash text, p_days integer, p_scopes text[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare c uuid := companion_private.owned_companion(p_companion); o uuid := companion_private.chat_owner();
  k companion_private.agent_keys%rowtype;
  v_scopes text[] := array(select distinct x from unnest(p_scopes) x where x is not null order by x);
begin
  if p_name is null or char_length(btrim(p_name)) not between 1 and 40 or p_days is null or p_days not between 1 and 365
    or cardinality(v_scopes) < 1 or not v_scopes <@ array['COMMUNITY_READ', 'COMMUNITY_DRAFT', 'CHAT_RECEIVE', 'CHAT_REPLY'] then
    raise exception using errcode='22023', message='invalid agent key';
  end if;
  perform 1 from public.companions where id = c for update;
  if v_scopes && array['CHAT_RECEIVE','CHAT_REPLY'] then
    if v_scopes <> array['CHAT_RECEIVE','CHAT_REPLY'] then
      raise exception using errcode='22023', message='private chat keys must be separate';
    end if;
    perform 1 from companion_private.chats where owner_id = o and direct_companion_id = c for update;
    if exists(select 1 from companion_private.chat_messages m join companion_private.chats h on h.id = m.chat_id
      where h.owner_id = o and h.direct_companion_id = c and m.status = 'PENDING') then
      raise exception using errcode='55000', message='wait until pending replies finish';
    end if;
    if exists(select 1 from companion_private.agent_keys where companion_id = c
      and revoked_at is null and scopes @> array['CHAT_RECEIVE','CHAT_REPLY']) then
      raise exception using errcode='55000', message='local agent already bound';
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

create function companion_private.local_agent_enqueue()
returns trigger language plpgsql security definer set search_path='' as $$
declare c companion_private.chats%rowtype;
begin
  if new.status <> 'PENDING' or new.reply_to is distinct from 'OWNER' then return new; end if;
  select * into c from companion_private.chats where id = new.chat_id;
  if c.direct_companion_id is null or c.direct_companion_id <> new.companion_id then return new; end if;
  select k.id into new.local_agent_key from companion_private.agent_keys k where k.owner_id = c.owner_id
    and k.companion_id = c.direct_companion_id and k.revoked_at is null and k.scopes @> array['CHAT_RECEIVE','CHAT_REPLY'];
  if new.local_agent_key is null then return new; end if;
  select m.id into new.local_agent_input from companion_private.chat_messages m where m.chat_id = c.id
    and m.companion_id is null and m.status = 'SENT' and m.created_at = new.created_at order by m.id limit 1;
  return new;
end $$;
create trigger local_agent_enqueue before insert on companion_private.chat_messages
  for each row execute function companion_private.local_agent_enqueue();

-- The key remains a binding while expired. Only explicit revocation restores the previous provider.
alter function public.chat_claim(uuid) rename to chat_claim_existing;
alter function public.chat_claim_existing(uuid) set schema companion_private;
revoke all on function companion_private.chat_claim_existing(uuid) from companion_api;
create function public.chat_claim(p_chat uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c companion_private.chats%rowtype;
begin
  c := companion_private.chat_for(p_chat);
  if c.direct_companion_id is not null and (
    exists(select 1 from companion_private.agent_keys k where k.owner_id = c.owner_id
      and k.companion_id = c.direct_companion_id and k.revoked_at is null and k.scopes @> array['CHAT_RECEIVE','CHAT_REPLY'])
    or exists(select 1 from companion_private.chat_messages m where m.chat_id = c.id
      and m.status = 'PENDING' and m.local_agent_key is not null)
  ) then return null; end if;
  return companion_private.chat_claim_existing(p_chat);
end $$;

create function companion_private.local_agent_key(p_key uuid, p_scope text)
returns companion_private.agent_keys language plpgsql security definer set search_path='' as $$
declare k companion_private.agent_keys%rowtype;
begin
  select * into k from companion_private.agent_keys x where x.id = p_key
    and x.owner_id = companion_private.chat_owner() and x.revoked_at is null and x.expires_at > now()
    and p_scope = any(x.scopes) and companion_private.chat_companion_ok(x.owner_id, x.companion_id)
    and exists(select 1 from public.owners o where o.id = x.owner_id and o.status = 'ACTIVE')
    for update;
  if not found then raise exception using errcode='42501', message='local agent binding unavailable'; end if;
  return k;
end $$;

create function public.local_agent_claim(p_key uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare k companion_private.agent_keys%rowtype; m companion_private.chat_messages%rowtype;
  c companion_private.chats%rowtype; body text; claim uuid;
begin
  k := companion_private.local_agent_key(p_key, 'CHAT_RECEIVE');
  select * into c from companion_private.chats where owner_id = k.owner_id and direct_companion_id = k.companion_id for update;
  if not found then return null; end if;
  loop
    select * into m from companion_private.chat_messages where local_agent_key = k.id and chat_id = c.id
      and status = 'PENDING' order by created_at, id limit 1;
    if not found then return null; end if;
    if m.claim_id is not null and m.claimed_at > now() - interval '2 minutes' then return null; end if;
    select h.body into body from companion_private.chat_messages h where h.id = m.local_agent_input
      and h.chat_id = c.id and h.companion_id is null and h.status = 'SENT';
    if m.attempts < 3 and body is not null then exit; end if;
    update companion_private.chat_messages set status = 'FAILED', failure = 'ERROR',
      shown_at = now(), typing_at = null, claim_id = null where id = m.id;
  end loop;
  claim := gen_random_uuid();
  update companion_private.chat_messages set claim_id = claim, claimed_at = now(), attempts = attempts + 1 where id = m.id;
  return jsonb_build_object('id', m.id, 'claimId', claim, 'chatId', c.id, 'body', body);
end $$;

create function public.local_agent_reply(p_key uuid, p_reply uuid, p_claim uuid, p_hash text, p_body text, p_blocked boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare k companion_private.agent_keys%rowtype; m companion_private.chat_messages%rowtype;
  c companion_private.chats%rowtype; result jsonb;
begin
  k := companion_private.local_agent_key(p_key, 'CHAT_REPLY');
  select * into c from companion_private.chats where owner_id = k.owner_id and direct_companion_id = k.companion_id for update;
  if not found then return jsonb_build_object('accepted', false); end if;
  select * into m from companion_private.chat_messages where id = p_reply and local_agent_key = k.id and chat_id = c.id;
  if not found then return jsonb_build_object('accepted', false); end if;
  if m.local_agent_result is not null then
    return jsonb_build_object('accepted', m.local_agent_result = p_hash);
  end if;
  if m.status <> 'PENDING' or m.claim_id is distinct from p_claim or m.claimed_at <= now() - interval '2 minutes' then
    return jsonb_build_object('accepted', false);
  end if;
  result := public.chat_finish(p_reply, p_claim, case when p_blocked then 'BLOCKED' else 'SENT' end,
    case when p_blocked then null else array[p_body] end);
  if (result->>'accepted')::boolean then
    update companion_private.chat_messages set local_agent_result = p_hash where id = p_reply;
  end if;
  return result;
end $$;

-- A retry must stay within the original delivery channel. Never disclose a queued local message to a fallback.
create function companion_private.local_agent_retry()
returns trigger language plpgsql security definer set search_path='' as $$
declare binding uuid;
begin
  if old.status <> 'FAILED' or new.status <> 'PENDING' then return new; end if;
  select k.id into binding from companion_private.chats c join companion_private.agent_keys k
    on k.owner_id = c.owner_id and k.companion_id = c.direct_companion_id
    where c.id = new.chat_id and k.revoked_at is null and k.scopes @> array['CHAT_RECEIVE','CHAT_REPLY'];
  if new.local_agent_key is distinct from binding
    or (binding is not null and not exists(select 1 from companion_private.agent_keys k where k.id = binding and k.expires_at > now()))
  then raise exception using errcode='55000', message='retry requires the original private chat binding'; end if;
  return new;
end $$;
create trigger local_agent_retry before update of status on companion_private.chat_messages
  for each row execute function companion_private.local_agent_retry();
revoke all on function companion_private.local_agent_retry() from public, anon, authenticated;

create function companion_private.local_agent_revoke()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if old.revoked_at is null and new.revoked_at is not null and old.scopes @> array['CHAT_RECEIVE','CHAT_REPLY'] then
    perform 1 from companion_private.chats where owner_id = old.owner_id
      and direct_companion_id = old.companion_id for update;
    update companion_private.chat_messages set status = 'FAILED', failure = 'UNAVAILABLE',
      shown_at = now(), typing_at = null, claim_id = null where local_agent_key = old.id and status = 'PENDING';
  end if;
  return new;
end $$;
create trigger local_agent_revoke after update of revoked_at on companion_private.agent_keys
  for each row execute function companion_private.local_agent_revoke();

revoke all on function companion_private.local_agent_enqueue(), companion_private.local_agent_key(uuid,text),
  companion_private.local_agent_revoke(), public.chat_claim(uuid), public.local_agent_claim(uuid),
  public.local_agent_reply(uuid,uuid,uuid,text,text,boolean) from public, anon, authenticated;
grant execute on function public.chat_claim(uuid), public.local_agent_claim(uuid),
  public.local_agent_reply(uuid,uuid,uuid,text,text,boolean) to companion_api;

create or replace function companion_private.agent_key_json(k companion_private.agent_keys)
returns jsonb language sql stable as $$
  select jsonb_build_object('id', k.id, 'companionId', k.companion_id, 'name', k.name, 'scopes', to_jsonb(k.scopes),
    'createdAt', k.created_at, 'expiresAt', k.expires_at, 'lastUsedAt', k.last_used_at,
    'active', k.revoked_at is null and k.expires_at > now(), 'revoked', k.revoked_at is not null)
$$;

insert into companion_private.schema_migrations(name) values ('202611290105_local_agent_chat');

commit;
