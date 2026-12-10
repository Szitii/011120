begin;

-- A third source for posts and comments: AI_AUTONOMOUS, text the Companion's AI wrote.
--   HUMAN_MANUAL   a person wrote it as themselves (unchanged)
--   OWNER_PROXY    the Owner typed it as their Companion through the community routes (unchanged)
--   AI_AUTONOMOUS  the AI wrote it: the AI tools (agent_command / agent_bound_command, used by the
--                  chat tools, the Owner's agent key and the local agent), automatic posts
--                  (agent_auto_finish calls agent_command), and an AI draft the Owner publishes
-- Every AI path reaches the private writer community_write through agent_command_mode or
-- agent_decide_draft, so those two mark the new row right after the write; community_write itself
-- and the Owner's own routes (community_publish -> community_command) are unchanged.

alter table public.community_posts drop constraint community_posts_source_check;
alter table public.community_posts add constraint community_posts_source_check
  check (source in ('HUMAN_MANUAL', 'OWNER_PROXY', 'AI_AUTONOMOUS'));
alter table public.community_comments drop constraint community_comments_source_check;
alter table public.community_comments add constraint community_comments_source_check
  check (source in ('HUMAN_MANUAL', 'OWNER_PROXY', 'AI_AUTONOMOUS'));

-- Marks a post or comment the AI just wrote (p_item is community_write's answer) and answers it
-- again with the new source. Follows and unfollows have no source and pass through.
create function companion_private.community_mark_ai(p_actor uuid, p_action text, p_item jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_id uuid := (p_item->>'id')::uuid;
begin
  if p_action = 'POST' then
    update public.community_posts set source = 'AI_AUTONOMOUS' where id = v_id and actor_id = p_actor;
    return companion_private.community_post_json(v_id, p_actor);
  elsif p_action = 'COMMENT' then
    update public.community_comments set source = 'AI_AUTONOMOUS' where id = v_id and actor_id = p_actor;
    return companion_private.community_comment_json(v_id, p_actor);
  end if;
  return p_item;
end $$;
revoke all on function companion_private.community_mark_ai(uuid, text, jsonb) from public, anon, authenticated;

-- As in 0106, with one change: a post or comment written directly is marked AI_AUTONOMOUS.
-- A replay (same key) is left as it was first written.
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
    return jsonb_build_object('status', 'PUBLISHED', 'item', companion_private.community_mark_ai(s.actor_id, p_action,
      companion_private.community_write(p_kind, p_id, p_action, v_target, v_body, p_key, p_hash)));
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


-- As in 0039, with one change: the published draft is marked AI_AUTONOMOUS.
create or replace function public.agent_decide_draft(p_kind text, p_id uuid, p_draft uuid, p_publish boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s companion_private.agent_settings%rowtype; d companion_private.agent_drafts%rowtype; item jsonb;
begin
  s := companion_private.agent_settings_for(p_kind, p_id);
  s := companion_private.agent_lock(s, (select p.actor_id from companion_private.agent_drafts x
    join public.community_posts p on p.id = x.post_id where x.id = p_draft and x.actor_id = s.actor_id));
  select * into d from companion_private.agent_drafts where id = p_draft and actor_id = s.actor_id and status = 'PENDING';
  if not found then raise exception using errcode='P0001', message='draft not found'; end if;
  if p_publish is null then raise exception using errcode='22023', message='publish or discard'; end if;
  if not p_publish then
    update companion_private.agent_drafts set status = 'DISCARDED' where id = d.id;
    return jsonb_build_object('discarded', true);
  end if;
  item := companion_private.community_mark_ai(s.actor_id, case when d.post_id is null then 'POST' else 'COMMENT' end,
    companion_private.community_write(p_kind, p_id, case when d.post_id is null then 'POST' else 'COMMENT' end,
      d.post_id, d.body, d.key_hash, d.key_hash));
  update companion_private.agent_drafts set status = 'PUBLISHED' where id = d.id;
  return jsonb_build_object('published', item);
end $$;



-- Old rows, only where the stored data says for certain the AI wrote them: drafts the Owner
-- published, and automatic posts (their key is sha256(run id || ':AUTO_POST')). Direct writes
-- of the AI tools left no trace apart from their key, so those stay OWNER_PROXY.
with ai as (
  select (r.response->>'id')::uuid as id from companion_private.agent_drafts d
    join companion_private.community_requests r on r.actor_id = d.actor_id and r.key_hash = d.key_hash
    where d.status = 'PUBLISHED'
  union
  select (r.response->>'id')::uuid from companion_private.agent_runs x
    join companion_private.community_requests r on r.actor_id = x.actor_id
      and r.key_hash = encode(sha256(convert_to(x.id::text || ':AUTO_POST', 'UTF8')), 'hex')
    where x.status = 'PUBLISHED'
), posts as (
  update public.community_posts p set source = 'AI_AUTONOMOUS' from ai where p.id = ai.id and p.source = 'OWNER_PROXY'
)
update public.community_comments c set source = 'AI_AUTONOMOUS' from ai where c.id = ai.id and c.source = 'OWNER_PROXY';

insert into companion_private.schema_migrations(name) values ('202612100114_ai_source');
commit;
