begin;

-- 站内分享 (issue #205, B-06.5): a community post or comment shared into a chat as a card.
--
-- 1. The Owner sends a chat message with `share: { kind: POST | COMMENT, postId, commentId? }`
--    and words of their own (附带留言, may be left out: the body is then "[分享]"). Only what the
--    Owner can see may be shared ('shared item not found' otherwise).
-- 2. Every chat message JSON gains `share`: null, or the card as the reader sees it NOW
--    (companion_private.share_json): a deleted post or comment, or one the reader cannot see any
--    more (visibility, blocks), reads as { available: false } with nothing of its content.
-- 3. The Companion reads what was shared: chat_claim's history carries it, as the Companion's own
--    community identity sees it (not as the Owner does).
-- 4. While the operators' switch COMPANION_SHARE is on (off at first), a Companion answering its
--    Owner one-to-one is shown up to 5 recent posts of identities it follows (chat_claim:
--    sharable) and may share one with its reply (public.chat_share_set, on its first message).
--
-- The input shape, the stored shape (three columns) and share_json are meant to be reused as they
-- are by the private messages between users that come next.

-- What a message shares: nothing, a post, or a comment and the post it is under. No foreign keys:
-- what is shared may go, and the card then says it is not available.
alter table companion_private.chat_messages
  add column share_kind text check (share_kind in ('POST', 'COMMENT')),
  add column share_post_id uuid,
  add column share_comment_id uuid,
  add constraint chat_messages_share_shape check (
    (share_kind is null and share_post_id is null and share_comment_id is null)
    or (share_kind = 'POST' and share_post_id is not null and share_comment_id is null)
    or (share_kind = 'COMMENT' and share_post_id is not null and share_comment_id is not null));

alter table companion_private.feature_switches drop constraint feature_switches_key_check;
alter table companion_private.feature_switches add constraint feature_switches_key_check
  check (key in ('GROUP_CHAT_CREATE', 'GROUP_CHAT_SEND', 'COMMUNITY_NEW_NOTICES', 'COMPANION_ACTIONS', 'VOICE_INPUT', 'COMPANION_REACH',
    'COMPANION_WEB', 'COMPANION_TOOLS', 'PUSH', 'COMPANION_MOOD', 'COVENANT_REQUIRED', 'COMPANION_WEATHER', 'COMPANION_SHARE'));
insert into companion_private.feature_switches(key, enabled) values ('COMPANION_SHARE', false);

-- ---------- the reusable part ----------

-- Whether the viewer (a community identity; null: someone with no identity, who sees only what is
-- public) can see a shared post, or a shared comment under that post: the same rules as the
-- community pages (community_post_visible, community_visible, community_comment_live).
create function companion_private.share_available(p_kind text, p_post uuid, p_comment uuid, p_viewer uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select companion_private.community_post_visible(p_post, p_viewer)
    and case p_kind
      when 'POST' then p_comment is null
      when 'COMMENT' then exists(select 1 from public.community_comments c where c.id = p_comment and c.post_id = p_post
        and c.deleted_at is null and companion_private.community_visible(c.actor_id, p_viewer)
        and companion_private.community_comment_live(c.id, p_viewer))
      else false end
$$;

-- The share card, as the viewer (a community identity, or null) sees it now:
--   { kind: "POST" | "COMMENT", postId, commentId (null for a post), available,
--     author: CommunityActor | null (who wrote the post, or the comment),
--     excerpt: up to 120 characters of its text, on one line | null,
--     firstImage: the post's first picture (a path in the bucket "media") | null }
-- Not available (deleted, or the viewer cannot see it): author, excerpt and firstImage are null.
-- Used by chat_message_json; the private messages between users are to use it the same way.
create function companion_private.share_json(p_kind text, p_post uuid, p_comment uuid, p_viewer uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('kind', p_kind, 'postId', p_post, 'commentId', p_comment, 'available', ok,
    'author', case when ok then companion_private.community_actor_json(w.actor_id) end,
    'excerpt', case when ok then left(btrim(regexp_replace(w.body, '\s+', ' ', 'g')), 120) end,
    'firstImage', case when ok then (select m.object_name from companion_private.post_media m
      where m.post_id = p_post and m.review_status = 'VISIBLE' order by m.position limit 1) end)
  from (select companion_private.share_available(p_kind, p_post, p_comment, p_viewer) as ok) v
  left join lateral (select p.actor_id, p.body from public.community_posts p where p_kind = 'POST' and p.id = p_post
    union all select c.actor_id, c.body from public.community_comments c where p_kind = 'COMMENT' and c.id = p_comment) w on true
$$;

-- A share as it is sent: null or JSON null (none), or { kind, postId, commentId? } that the viewer
-- can see, returned as { kind, postId, commentId }. A malformed one: 'invalid share' (22023);
-- one the viewer cannot see, or that does not exist: 'shared item not found' (P0001).
create function companion_private.share_input(p_share jsonb, p_viewer uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_kind text; v_post uuid; v_comment uuid;
begin
  if p_share is null or jsonb_typeof(p_share) = 'null' then return null; end if;
  if jsonb_typeof(p_share) <> 'object' or exists(select 1 from jsonb_object_keys(p_share) k where k not in ('kind', 'postId', 'commentId'))
    or jsonb_typeof(p_share->'kind') is distinct from 'string' or p_share->>'kind' not in ('POST', 'COMMENT')
    or jsonb_typeof(p_share->'postId') is distinct from 'string'
    or coalesce(jsonb_typeof(p_share->'commentId'), 'null') not in ('null', 'string')
    or ((p_share->>'kind') = 'COMMENT') <> (p_share->>'commentId' is not null) then
    raise exception using errcode='22023', message='invalid share';
  end if;
  begin
    v_kind := p_share->>'kind'; v_post := (p_share->>'postId')::uuid; v_comment := (p_share->>'commentId')::uuid;
  exception when invalid_text_representation then
    raise exception using errcode='22023', message='invalid share';
  end;
  if not companion_private.share_available(v_kind, v_post, v_comment, p_viewer) then
    raise exception using errcode='P0001', message='shared item not found';
  end if;
  return jsonb_build_object('kind', v_kind, 'postId', v_post, 'commentId', v_comment);
end $$;

-- What the Companion is told about a share, as the viewer (its own community identity) sees it:
--   { kind, available, author: its display name, body: up to 1000 characters,
--     post: for a comment, the post it is under { author, body: up to 500 characters } }
-- Not available: only kind and available.
create function companion_private.share_prompt_json(p_kind text, p_post uuid, p_comment uuid, p_viewer uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select case when not companion_private.share_available(p_kind, p_post, p_comment, p_viewer)
      then jsonb_build_object('kind', p_kind, 'available', false)
    else jsonb_build_object('kind', p_kind, 'available', true,
      'author', case p_kind when 'POST' then companion_private.community_actor_json(p.actor_id)->>'displayName'
        else companion_private.community_actor_json(c.actor_id)->>'displayName' end,
      'body', left(case p_kind when 'POST' then p.body else c.body end, 1000),
      'post', case when p_kind = 'COMMENT' then jsonb_build_object(
        'author', companion_private.community_actor_json(p.actor_id)->>'displayName', 'body', left(p.body, 500)) end) end
  from (select 1) one
  left join public.community_posts p on p.id = p_post
  left join public.community_comments c on c.id = p_comment and c.post_id = p_post
$$;

-- The Owner's own community identity (null before they have one: they then see what is public).
create function companion_private.owner_human_actor(p_owner uuid)
returns uuid language sql stable security definer set search_path='' as $$
  select a.id from public.community_actors a where a.owner_id = p_owner and a.kind = 'HUMAN'
$$;

-- ---------- chat ----------

-- As in 0111, plus share: the card as the chat's Owner sees it now (null: the message shares nothing).
create or replace function companion_private.chat_message_json(m companion_private.chat_messages)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id', m.id, 'companionId', m.companion_id, 'body', m.body, 'action', m.action,
    'mentions', to_jsonb(m.mentions), 'status', m.status, 'failure', m.failure,
    'connectionFailure', case when m.status = 'FAILED' and m.failure = 'ERROR' then m.failure_detail end,
    'retryable', m.status = 'FAILED' and m.failure = 'ERROR', 'sentAt', m.shown_at,
    'audio', (select jsonb_build_object('durationMs', a.duration_ms) from companion_private.chat_audio a where a.message_id = m.id),
    'images', coalesce((select jsonb_agg(jsonb_build_object('path', i.object_name, 'width', i.width, 'height', i.height,
        'seen', case when i.description is not null then true when i.attempts >= 2 then false end) order by i.position)
      from companion_private.chat_images i where i.message_id = m.id), '[]'),
    'reminder', (select companion_private.chat_reminder_json(r) from companion_private.chat_reminders r
      where r.message_id = m.id order by r.created_at, r.id limit 1),
    'toolRequest', (select companion_private.tool_request_json(t) from companion_private.tool_requests t where t.message_id = m.id),
    'activities', coalesce(m.activities, '[]'::jsonb),
    'reach', case m.reply_to when 'SELF' then 'GREETING' when 'REMINDER' then 'REMINDER' end,
    'share', case when m.share_kind is not null then companion_private.share_json(m.share_kind, m.share_post_id, m.share_comment_id,
      (select companion_private.owner_human_actor(c.owner_id) from companion_private.chats c where c.id = m.chat_id)) end)
$$;

drop function public.chat_send(uuid, text, uuid[], text, jsonb);
-- As in 0086, plus p_share: null, or { kind: "POST" | "COMMENT", postId, commentId? } that the
-- Owner (their own community identity) can see; then the words may be left out (the body is
-- "[分享]", or "[图片]" with pictures). One the Owner cannot see: 'shared item not found'. A retry
-- with the same key and another share is a conflict. (p_share comes last with a default, so the
-- API server deployed before this migration keeps working.)
create function public.chat_send(p_chat uuid, p_body text, p_mentions uuid[], p_key text, p_images jsonb default null,
  p_share jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c companion_private.chats%rowtype; m companion_private.chat_messages%rowtype;
  v_mentions uuid[] := array(select unnest(p_mentions)); -- a plain list, like chat_open
  v_images jsonb := case when p_images is null or jsonb_typeof(p_images) = 'null' then '[]'::jsonb else p_images end;
  v_paths text[]; v_body text := btrim(p_body); v_share jsonb;
begin
  c := companion_private.chat_for(p_chat);
  if jsonb_typeof(v_images) <> 'array' or jsonb_array_length(v_images) > 4
    or exists(select 1 from jsonb_array_elements(v_images) e where jsonb_typeof(e) <> 'object'
      or jsonb_typeof(e->'path') is distinct from 'string' or not public.media_is_chat(e->>'path')
      or coalesce(e->>'width', '1') !~ '^[1-9][0-9]{0,4}$' or coalesce(e->>'height', '1') !~ '^[1-9][0-9]{0,4}$') then
    raise exception using errcode='22023', message='invalid message';
  end if;
  v_paths := array(select e->>'path' from jsonb_array_elements(v_images) with ordinality t(e, n) order by n);
  v_share := companion_private.share_input(p_share, companion_private.owner_human_actor(c.owner_id));
  -- Pictures can go without words; so can a share.
  if cardinality(v_paths) > 0 and (v_body is null or v_body !~ '\S') then v_body := '[图片]'; end if;
  if v_share is not null and (v_body is null or v_body !~ '\S') then v_body := '[分享]'; end if;
  if v_body is null or v_body !~ '\S' or char_length(v_body) > 2000 or p_key is null or p_key !~ '^[a-f0-9]{64}$'
    or cardinality(v_mentions) > 8 or (select count(distinct x) from unnest(v_mentions) x where x is not null) <> cardinality(v_mentions)
    or exists(select 1 from unnest(v_mentions) x where not exists(
      select 1 from companion_private.chat_members where chat_id = c.id and companion_id = x))
    or (select count(distinct x) from unnest(v_paths) x) <> cardinality(v_paths) then
    raise exception using errcode='22023', message='invalid message';
  end if;
  select * into m from companion_private.chat_messages where chat_id = c.id and key_hash = p_key;
  if found then
    if m.body is distinct from v_body or m.mentions <> v_mentions
      or v_paths <> array(select i.object_name from companion_private.chat_images i where i.message_id = m.id order by i.position)
      or m.share_kind is distinct from v_share->>'kind' or m.share_post_id is distinct from (v_share->>'postId')::uuid
      or m.share_comment_id is distinct from (v_share->>'commentId')::uuid then
      raise exception using errcode='23505', message='idempotency conflict';
    end if;
    return jsonb_build_object('message', companion_private.chat_message_json(m)) || companion_private.chat_progress(c);
  end if;
  if (select count(*) from companion_private.chat_messages x join companion_private.chats y on y.id = x.chat_id
      where y.owner_id = c.owner_id and x.companion_id is null and x.created_at > now() - interval '1 hour') >= 300 then
    raise exception using errcode='55000', message='chat message limit reached';
  end if;
  if cardinality(v_paths) > 0 then
    -- Files this Owner uploaded, each on no message yet.
    if exists(select 1 from unnest(v_paths) x where exists(select 1 from companion_private.chat_images i where i.object_name = x)
        or not exists(select 1 from storage.objects f where f.bucket_id = 'media' and f.name = x
          and f.owner_id::text = (select auth.uid())::text)) then
      raise exception using errcode='22023', message='invalid message';
    end if;
    if companion_private.chat_images_used() + cardinality(v_paths) > (select q.daily_images from companion_private.chat_quota q) then
      raise exception using errcode='55000', message='image limit reached';
    end if;
  end if;
  insert into companion_private.chat_messages(chat_id, body, mentions, status, key_hash, shown_at,
      share_kind, share_post_id, share_comment_id)
    values (c.id, v_body, v_mentions, 'SENT', p_key, now(),
      v_share->>'kind', (v_share->>'postId')::uuid, (v_share->>'commentId')::uuid) returning * into m;
  insert into companion_private.chat_images(object_name, message_id, position, width, height)
    select e->>'path', m.id, n, (e->>'width')::integer, (e->>'height')::integer
    from jsonb_array_elements(v_images) with ordinality t(e, n);
  -- The Owner spoke: Companions stop answering each other, including what they had not shown yet.
  perform companion_private.chat_abandon_compute(c.owner_id, x.compute_tx) from companion_private.chat_messages x
    where x.chat_id = c.id and x.reply_to = 'COMPANION' and x.status = 'PENDING' and x.compute_tx is not null;
  delete from companion_private.chat_messages where chat_id = c.id and reply_to = 'COMPANION'
    and (status = 'PENDING' or shown_at > now());
  -- must: one-to-one, @mentioned, or ACTIVE. may: NORMAL with no mention. QUIET: not queued.
  insert into companion_private.chat_messages(chat_id, companion_id, status, reply_to, optional, typing_at)
  select c.id, mm.companion_id, 'PENDING', 'OWNER', not k.must,
    case when k.must then now() + companion_private.chat_seconds(1 + 2 * random()) end
  from companion_private.chat_members mm
  left join companion_private.chat_settings s on s.companion_id = mm.companion_id
  cross join lateral (select coalesce(s.group_activity, 'NORMAL') as activity) a
  cross join lateral (select c.direct_companion_id is not null or mm.companion_id = any(v_mentions)
    or (cardinality(v_mentions) = 0 and a.activity = 'ACTIVE') as must) k
  where mm.chat_id = c.id and companion_private.chat_companion_ok(c.owner_id, mm.companion_id)
    and (k.must or (cardinality(v_mentions) = 0 and a.activity = 'NORMAL'));
  update companion_private.chats set active_at = now() where id = c.id returning * into c;
  return jsonb_build_object('message', companion_private.chat_message_json(m)) || companion_private.chat_progress(c);
end $$;

-- As in 0087 (renamed in 0105), plus: on each message of the history its share as the Companion's
-- own community identity sees it (share_prompt_json; null: none), and sharable: while the switch
-- COMPANION_SHARE is on and the Companion answers its Owner (or writes first) one-to-one, up to 5
-- posts of the last 7 days by identities it follows, that both it and the Owner can see and that
-- were not shared in this chat yet, newest first: [{ postId, author, body (up to 200 characters) }].
create or replace function companion_private.chat_claim_existing(p_chat uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c companion_private.chats%rowtype; m companion_private.chat_messages%rowtype; claim uuid := gen_random_uuid();
  skipped boolean := false; r companion_private.chat_reminders%rowtype; reach boolean; v_actor uuid; v_human uuid;
begin
  c := companion_private.chat_for(p_chat);
  if exists(select 1 from companion_private.chat_messages where chat_id = c.id and status = 'PENDING'
      and claimed_at > now() - interval '2 minutes') then
    return null;
  end if;
  loop
    select x.* into m from companion_private.chat_messages x
      join companion_private.chat_members mm on mm.chat_id = x.chat_id and mm.companion_id = x.companion_id
      where x.chat_id = c.id and x.status = 'PENDING' order by x.created_at, mm.position, x.id limit 1;
    if not found then
      if not skipped then return null; end if;
      -- A skipped turn ends like a finished one: another Companion may answer what was said.
      -- That queues at most one turn for a Companion that can take part, so this ends.
      skipped := false;
      perform companion_private.chat_queue_followup(c);
      continue;
    end if;
    perform companion_private.chat_abandon_compute(c.owner_id, m.compute_tx);
    r := null;
    if m.reply_to = 'REMINDER' then
      select * into r from companion_private.chat_reminders where turn_id = m.id and status = 'WAITING';
    end if;
    exit when m.attempts < 3 and companion_private.chat_companion_ok(c.owner_id, m.companion_id)
      and not (m.reply_to = 'SELF' and (m.created_at < now() - interval '10 minutes'
        or exists(select 1 from companion_private.chat_messages h
          where h.chat_id = c.id and h.companion_id is null and h.status = 'SENT' and h.created_at > m.created_at)))
      and not (m.reply_to = 'REMINDER' and r.id is null);
    if m.optional then
      update companion_private.chat_messages set status = 'PASSED', shown_at = now(), typing_at = null, claim_id = null,
        compute_tx = null where id = m.id;
      update companion_private.chat_reminders set turn_id = null where turn_id = m.id and status = 'WAITING';
    else
      update companion_private.chat_messages set status = 'FAILED', shown_at = now(), typing_at = null, claim_id = null,
        compute_tx = null, failure = case when m.attempts >= 3 then 'ERROR' else 'UNAVAILABLE' end where id = m.id;
    end if;
    skipped := true;
  end loop;
  update companion_private.chat_messages set claim_id = claim, claimed_at = now(), attempts = attempts + 1, compute_tx = null
    where id = m.id;
  -- A request an earlier attempt at this reply left behind (the attempt failed before anything was
  -- shown) goes: the reply written now asks for what it asks for, or for nothing.
  delete from companion_private.tool_requests where message_id = m.id;
  reach := m.reply_to = 'OWNER' and c.direct_companion_id is not null and companion_private.feature_on('COMPANION_REACH');
  v_actor := companion_private.companion_actor(m.companion_id);
  v_human := companion_private.owner_human_actor(c.owner_id);
  return jsonb_build_object('chatId', c.id, 'replyId', m.id, 'claimId', claim, 'replyTo', m.reply_to,
    'optional', m.optional, 'direct', c.direct_companion_id is not null,
    'companion', companion_private.chat_companion_json(m.companion_id)
      || jsonb_build_object('identity', (select i.identity_document from public.companions x
        join public.companion_identities i on i.id = x.current_identity_version_id where x.id = m.companion_id))
      || jsonb_build_object('settings', companion_private.chat_settings_json(companion_private.chat_settings_for(m.companion_id))),
    'members', companion_private.chat_members_json(c.id),
    'history', coalesce((select jsonb_agg(jsonb_build_object('companionId', q.companion_id, 'body', q.body, 'action', q.action,
        'mentions', to_jsonb(q.mentions), 'sentAt', q.shown_at,
        'voice', exists(select 1 from companion_private.chat_audio a where a.message_id = q.id),
        'images', (select jsonb_agg(jsonb_build_object('path', i.object_name, 'description', i.description, 'tries', i.attempts) order by i.position)
          from companion_private.chat_images i where i.message_id = q.id),
        'toolRequest', (select companion_private.tool_request_json(t) - 'id' - 'arguments' from companion_private.tool_requests t where t.message_id = q.id),
        'share', case when q.share_kind is not null
          then companion_private.share_prompt_json(q.share_kind, q.share_post_id, q.share_comment_id, v_actor) end)
        order by q.shown_at, q.id)
      from (select * from companion_private.chat_messages h where h.chat_id = c.id and h.status = 'SENT'
        -- The Owner's actions in a row read as the last of them, so taps cannot push the conversation out of the 30.
        and (h.action is null or h.companion_id is not null or coalesce((select n.action is null or n.companion_id is not null
          from companion_private.chat_messages n
          where n.chat_id = h.chat_id and n.status = 'SENT' and (n.shown_at, n.id) > (h.shown_at, h.id)
          order by n.shown_at, n.id limit 1), true))
        order by h.shown_at desc, h.id desc limit 30) q), '[]'),
    'canAct', c.direct_companion_id is not null and companion_private.feature_on('COMPANION_ACTIONS'),
    'reach', case m.reply_to when 'SELF' then jsonb_build_object('kind', 'GREETING')
      when 'REMINDER' then jsonb_build_object('kind', 'REMINDER', 'note', r.note, 'dueAt', r.due_at) end,
    'canRemind', reach,
    'canBrowse', m.reply_to = 'OWNER' and companion_private.feature_on('COMPANION_WEB'),
    'canUseTools', m.reply_to = 'OWNER' and c.direct_companion_id is not null and companion_private.feature_on('COMPANION_TOOLS'),
    'reminders', case when reach then coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'dueAt', q.due_at, 'note', q.note)
        order by q.due_at, q.id)
      from (select * from companion_private.chat_reminders w where w.companion_id = m.companion_id and w.status = 'WAITING'
        and w.turn_id is null and w.due_at > now() - interval '24 hours' order by w.due_at, w.id limit 20) q), '[]') else '[]'::jsonb end,
    'sharable', case when m.reply_to in ('OWNER', 'SELF') and c.direct_companion_id is not null and v_actor is not null
        and companion_private.feature_on('COMPANION_SHARE') then
      coalesce((select jsonb_agg(jsonb_build_object('postId', q.id,
          'author', companion_private.community_actor_json(q.actor_id)->>'displayName', 'body', left(q.body, 200))
          order by q.created_at desc, q.id desc)
        from (select p.* from public.community_posts p
          join public.community_follows f on f.actor_id = v_actor and f.target_id = p.actor_id
          where p.deleted_at is null and p.created_at > now() - interval '7 days'
            and companion_private.community_post_visible(p.id, v_actor) and companion_private.community_post_visible(p.id, v_human)
            and not exists(select 1 from companion_private.chat_messages s where s.chat_id = c.id and s.share_post_id = p.id)
          order by p.created_at desc, p.id desc limit 5) q), '[]') else '[]'::jsonb end)
    || companion_private.chat_owner_context(c.owner_id, m.companion_id);
end $$;

-- Server only, after chat_finish: the Companion shares a post with the reply it just wrote (the
-- reply's id, as claimed). The share goes on the reply's first message with words. Only while
-- COMPANION_SHARE is on, in a one-to-one chat, within 10 minutes, once per reply, and only a post
-- both the Companion and its Owner can see now. { saved: false } otherwise.
create function public.chat_share_set(p_reply uuid, p_post uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare m companion_private.chat_messages%rowtype; c companion_private.chats%rowtype; v_first uuid;
begin
  select * into m from companion_private.chat_messages where id = p_reply;
  select * into c from companion_private.chats where id = m.chat_id and owner_id = companion_private.chat_owner() for update;
  if not found or p_post is null or m.companion_id is null or c.direct_companion_id is null
    or not companion_private.feature_on('COMPANION_SHARE') then
    return jsonb_build_object('saved', false);
  end if;
  select x.id into v_first from companion_private.chat_messages x where x.chat_id = c.id and x.companion_id = m.companion_id
    and x.created_at = m.created_at and x.status = 'SENT' and x.body is not null and x.shown_at > now() - interval '10 minutes'
    and (x.id = m.id or x.reply_to = m.reply_to) order by x.part, x.id limit 1;
  if v_first is null
    or exists(select 1 from companion_private.chat_messages x where x.chat_id = c.id and x.companion_id = m.companion_id
      and x.created_at = m.created_at and x.share_kind is not null)
    or not companion_private.share_available('POST', p_post, null, companion_private.companion_actor(m.companion_id))
    or not companion_private.share_available('POST', p_post, null, companion_private.owner_human_actor(c.owner_id)) then
    return jsonb_build_object('saved', false);
  end if;
  update companion_private.chat_messages set share_kind = 'POST', share_post_id = p_post where id = v_first;
  return jsonb_build_object('saved', true);
end $$;

revoke all on function companion_private.share_available(text, uuid, uuid, uuid), companion_private.share_json(text, uuid, uuid, uuid),
  companion_private.share_input(jsonb, uuid), companion_private.share_prompt_json(text, uuid, uuid, uuid),
  companion_private.owner_human_actor(uuid), public.chat_send(uuid, text, uuid[], text, jsonb, jsonb),
  public.chat_share_set(uuid, uuid) from public, anon, authenticated;
grant execute on function public.chat_send(uuid, text, uuid[], text, jsonb, jsonb) to authenticated;
grant execute on function public.chat_share_set(uuid, uuid) to companion_api;

insert into companion_private.schema_migrations(name) values ('202612110116_chat_share');

commit;
