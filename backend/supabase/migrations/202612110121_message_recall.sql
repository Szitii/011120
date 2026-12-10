begin;

-- 撤回消息 (issue #218, part 2): the Owner takes back one of their own messages.
--
--   POST /v0/chats/{chatId}/messages/{messageId}/recall  →  public.chat_recall
--
-- 1. Only the Owner's own messages (companion_id null) in their own chat, words, pictures, a share
--    or a voice message, within 24 hours of sending. A home-room action (摸头 and the like) is not
--    recalled. Recalling a recalled message again answers the same, so a retry is harmless.
-- 2. What it said goes for good, not only from view: the row keeps its place (id, chat, time) with
--    status RECALLED and body, mentions and the share emptied; its pictures (chat_images rows) and
--    its recording (chat_audio) are deleted. The picture files in Storage are then on no message:
--    the API server deletes them with the Owner's sign-in (and the app may, under the rule of 0086).
-- 3. Everywhere the Owner reads the chat (the page, the chat list's last message, read state) the
--    message shows as { status: RECALLED, body: null, images: [], share: null, audio: null }, so
--    the app draws "你撤回了一条消息" in its place. The text is never sent back.
-- 4. The Companion: in the history of every later turn (chat_claim) the message reads as
--    "（主人撤回了一条消息）" with nothing of what it said. Everything else that reads the chat for a
--    model (the local Agent's input, memories, diary, mood, greetings) reads SENT messages only, so
--    it never sees it at all.
-- 5. Replies to it not written yet (the PENDING turns queued with it) are let go as PASSED, a
--    model call under way included (its credits go back, its answer is refused). A reply already
--    written stays.
-- 6. The account export lists it as { recalled: true } without its words.

alter table companion_private.chat_messages drop constraint chat_messages_status_check;
alter table companion_private.chat_messages add constraint chat_messages_status_check
  check (status in ('SENT', 'PENDING', 'FAILED', 'BLOCKED', 'PASSED', 'RECALLED'));
-- Only the Owner's messages are recalled.
alter table companion_private.chat_messages add constraint chat_messages_recalled_owner
  check (status <> 'RECALLED' or companion_id is null);

-- Returns { message } and typing/replying, like a send. Not the Owner's chat, or not one of their
-- messages in it: 'message not found'. Older than 24 hours, an action, or not sent:
-- 'message cannot be recalled' (55000). Gives back the paths of the pictures it took off the
-- message as droppedImages, for the API server to delete the files (it does not pass them on).
create function public.chat_recall(p_chat uuid, p_message uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c companion_private.chats%rowtype; m companion_private.chat_messages%rowtype; v_paths text[] := '{}';
begin
  c := companion_private.chat_for(p_chat);
  select * into m from companion_private.chat_messages where id = p_message and chat_id = c.id and companion_id is null for update;
  if not found then raise exception using errcode='P0001', message='message not found'; end if;
  if m.status <> 'RECALLED' then
    if m.status <> 'SENT' or m.action is not null or m.shown_at <= now() - interval '24 hours' then
      raise exception using errcode='55000', message='message cannot be recalled';
    end if;
    -- Replies to it not written yet go (as chat_send lets Companions' follow-ups go).
    perform companion_private.chat_abandon_compute(c.owner_id, x.compute_tx) from companion_private.chat_messages x
      where x.chat_id = c.id and x.reply_to = 'OWNER' and x.status = 'PENDING' and x.created_at = m.created_at
        and x.compute_tx is not null;
    update companion_private.chat_messages set status = 'PASSED', optional = true, shown_at = now(), typing_at = null,
        claim_id = null, compute_tx = null
      where chat_id = c.id and reply_to = 'OWNER' and status = 'PENDING' and created_at = m.created_at;
    with gone as (delete from companion_private.chat_images where message_id = m.id returning object_name)
    select coalesce(array_agg(object_name), '{}') into v_paths from gone;
    delete from companion_private.chat_audio where message_id = m.id;
    update companion_private.chat_messages set status = 'RECALLED', body = null, mentions = '{}',
        share_kind = null, share_post_id = null, share_comment_id = null
      where id = m.id returning * into m;
  end if;
  return jsonb_build_object('message', companion_private.chat_message_json(m), 'droppedImages', to_jsonb(v_paths))
    || companion_private.chat_progress(c);
end $$;

-- As in 0040, with recalled messages on the page.
create or replace function public.chat_read(p_chat uuid, p_before_at timestamptz default null, p_before_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c companion_private.chats%rowtype; items jsonb; n integer; last_item jsonb;
begin
  if (p_before_at is null) <> (p_before_id is null) then raise exception using errcode='22023', message='invalid cursor'; end if;
  select * into c from companion_private.chats where id = p_chat and owner_id = companion_private.chat_owner();
  if not found then raise exception using errcode='P0001', message='chat not found'; end if;
  select coalesce(jsonb_agg(companion_private.chat_message_json(q.x) order by (q.x).shown_at desc, (q.x).id desc), '[]') into items
  from (select x from companion_private.chat_messages x
    where x.chat_id = c.id and x.status in ('SENT', 'FAILED', 'BLOCKED', 'RECALLED') and x.shown_at <= now()
      and (p_before_at is null or (x.shown_at, x.id) < (p_before_at, p_before_id))
    order by x.shown_at desc, x.id desc limit 31) q;
  n := jsonb_array_length(items);
  if n > 30 then items := items - 30; end if;
  last_item := items->(jsonb_array_length(items) - 1);
  return jsonb_build_object('chat', companion_private.chat_json(c), 'items', items,
    'nextCursor', case when n > 30 then to_char((last_item->>'sentAt')::timestamptz at time zone 'UTC',
      'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') || '|' || (last_item->>'id') end);
end $$;

-- As in 0046: a recalled message can be the last message, and read up to.
create or replace function companion_private.chat_json(c companion_private.chats)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id', c.id, 'title', c.title, 'direct', c.direct_companion_id is not null,
    'members', companion_private.chat_members_json(c.id),
    'lastMessage', (select companion_private.chat_message_json(x) from companion_private.chat_messages x
      where x.chat_id = c.id and x.status in ('SENT', 'FAILED', 'BLOCKED', 'RECALLED') and x.shown_at <= now()
      order by x.shown_at desc, x.id desc limit 1),
    'unreadCount', companion_private.chat_unread(c),
    'readUpTo', (select r.read_id from companion_private.chat_reads r where r.chat_id = c.id and r.owner_id = c.owner_id),
    'activeAt', c.active_at) || companion_private.chat_progress(c)
$$;

create or replace function public.chat_mark_read(p_chat uuid, p_message uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c companion_private.chats%rowtype; m companion_private.chat_messages%rowtype;
begin
  select * into c from companion_private.chats where id = p_chat and owner_id = companion_private.chat_owner();
  if not found then raise exception using errcode='P0001', message='chat not found'; end if;
  select * into m from companion_private.chat_messages
  where id = p_message and chat_id = c.id and status in ('SENT', 'FAILED', 'BLOCKED', 'RECALLED') and shown_at <= now();
  if not found then raise exception using errcode='P0001', message='message not found'; end if;
  insert into companion_private.chat_reads as r (chat_id, owner_id, read_at, read_id) values (c.id, c.owner_id, m.shown_at, m.id)
  on conflict (chat_id, owner_id) do update set read_at = excluded.read_at, read_id = excluded.read_id
    where (excluded.read_at, excluded.read_id) > (r.read_at, r.read_id);
  return companion_private.chat_json(c);
end $$;

-- As in 0086, plus recalled messages: { ..., body: null, recalled: true } (recalled is false on the others).
create or replace function companion_private.export_messages(p_chat uuid, p_from timestamptz)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'messages', coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'at', m.shown_at, 'companionId', m.companion_id, 'body', m.body,
        'action', m.action, 'voice', exists(select 1 from companion_private.chat_audio a where a.message_id = m.id),
        'images', coalesce((select jsonb_agg(i.object_name order by i.position) from companion_private.chat_images i where i.message_id = m.id), '[]'),
        'reach', case m.reply_to when 'SELF' then 'GREETING' when 'REMINDER' then 'REMINDER' end,
        'recalled', m.status = 'RECALLED') order by m.shown_at, m.id)
      filter (where p_from is null or m.shown_at >= p_from), '[]'),
    'omitted', count(*) filter (where m.shown_at < p_from))
  from companion_private.chat_messages m where m.chat_id = p_chat and m.status in ('SENT', 'RECALLED') and m.shown_at <= now()
$$;

-- As in 0116, plus: a message the Owner recalled stays in the history where it was, as
-- { companionId: null, body: "（主人撤回了一条消息）", action: null, mentions: [], voice: false,
-- images: null, share: null }, so the Companion knows something was taken back, never what.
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
    'history', coalesce((select jsonb_agg(jsonb_build_object('companionId', q.companion_id,
        'body', case when q.status = 'RECALLED' then '（主人撤回了一条消息）' else q.body end, 'action', q.action,
        'mentions', to_jsonb(q.mentions), 'sentAt', q.shown_at,
        'voice', exists(select 1 from companion_private.chat_audio a where a.message_id = q.id),
        'images', (select jsonb_agg(jsonb_build_object('path', i.object_name, 'description', i.description, 'tries', i.attempts) order by i.position)
          from companion_private.chat_images i where i.message_id = q.id),
        'toolRequest', (select companion_private.tool_request_json(t) - 'id' - 'arguments' from companion_private.tool_requests t where t.message_id = q.id),
        'share', case when q.share_kind is not null
          then companion_private.share_prompt_json(q.share_kind, q.share_post_id, q.share_comment_id, v_actor) end)
        order by q.shown_at, q.id)
      from (select * from companion_private.chat_messages h where h.chat_id = c.id and h.status in ('SENT', 'RECALLED')
        -- The Owner's actions in a row read as the last of them, so taps cannot push the conversation out of the 30.
        and (h.action is null or h.companion_id is not null or coalesce((select n.action is null or n.companion_id is not null
          from companion_private.chat_messages n
          where n.chat_id = h.chat_id and n.status in ('SENT', 'RECALLED') and (n.shown_at, n.id) > (h.shown_at, h.id)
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

revoke all on function public.chat_recall(uuid, uuid) from public, anon, authenticated;
grant execute on function public.chat_recall(uuid, uuid) to authenticated;

insert into companion_private.schema_migrations(name) values ('202612110121_message_recall');

commit;
