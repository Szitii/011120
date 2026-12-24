begin;
-- First of all: the chat functions of the running server lock a chat and then read chat_quota, so the other order could deadlock with them.
lock table companion_private.chats in access exclusive mode;

-- 对话质量: a Companion that is still itself after three months of talk, and that speaks first when it is new.
--
--  1. The window. A reply sees as many of the newest messages as fit chat_quota.history_chars (and
--     history_messages), not the last 30. chats.history_from is where the window starts: it stays
--     put while messages are added at the end, and jumps forward by a third once they no longer
--     fit. So the conversation a model is sent begins the same way turn after turn, and the provider
--     charges its cached price for it.
--  2. Memory. The talk is looked at sooner (every memory_every messages of the Owner, or
--     memory_every_often), as soon as there is as much of it as one look reads (memory_batch_chars),
--     and when it has gone quiet (memory_due, for the API server's timer). One look is handed exactly
--     what it can read, so covers_until never passes a message nobody read. It may keep
--     memory_notes sentences. Each has an importance; at 200, the least important goes first.
--  3. The summary. The same look writes one running summary of the one-to-one chat
--     (chat_summaries). A reply is told it once older talk has left the window. It is the Owner's:
--     in their export, and deleted with the chat, with any memory, and with a recalled message it was
--     written after (summary_forget).
--  4. The first word (COMPANION_GREETING). A Companion made after this migration says something
--     first, once, on the platform's model, through a turn of its own like any other (reply_to
--     SELF) in a chat nobody has spoken in yet. One that is nothing but a name does not.
--  5. The mood no longer has anything to do with how long the Owner was away.
--  6. A reply's model can say that the Owner's words showed a crisis the word list did not find
--     (chat_crisis_flag): recorded like the ones it does find.

-- ---------- the numbers the operators can tune ----------

alter table companion_private.chat_quota
  -- What a reply is told of the conversation, at most: characters, and messages.
  add column history_chars integer not null default 12000 check (history_chars between 2000 and 20000),
  add column history_messages integer not null default 400 check (history_messages between 30 and 1000),
  -- 自动记忆: a look after this many messages of the Owner (偶尔, 经常) ...
  add column memory_every integer not null default 15 check (memory_every between 1 and 1000),
  add column memory_every_often integer not null default 6 check (memory_every_often between 1 and 1000),
  -- ... or once nobody has written for this long;
  add column memory_quiet_minutes integer not null default 30 check (memory_quiet_minutes between 5 and 1440),
  -- how much of the talk one look reads, in characters, and how many sentences it may keep.
  add column memory_batch_chars integer not null default 5000 check (memory_batch_chars between 2500 and 8000),
  add column memory_notes integer not null default 6 check (memory_notes between 1 and 20);

-- What one call may book. A reply with the longer conversation, a look that also writes the summary,
-- and a diary entry with more memories are larger than the ceilings of 0005 and 0045. That table refuses changes while the system runs;
-- its numbers are decided in migrations.
alter table companion_private.compute_reason_policies disable trigger compute_reason_policies_immutable;
update companion_private.compute_reason_policies set max_input_tokens = 32000, registry_version = 'compute-reasons/0.5.0'
  where reason_code = 'OWNER_DIRECT_RESPONSE';
update companion_private.compute_reason_policies set max_input_tokens = 16000, max_output_tokens = 1500, registry_version = 'compute-reasons/0.5.0'
  where reason_code = 'MEMORY_CONSOLIDATION';
update companion_private.compute_reason_policies set max_input_tokens = 24000, registry_version = 'compute-reasons/0.5.0'
  where reason_code = 'DIARY_ENTRY';
alter table companion_private.compute_reason_policies enable trigger compute_reason_policies_immutable;

-- ---------- the window ----------

-- Null: from the first message.
alter table companion_private.chats add column history_from timestamptz;

-- About how many characters a message takes in what a model is told: its words, whose they are, and
-- what the API server writes for its pictures, share and tool result (prompt.ts).
create function companion_private.chat_told_chars(h companion_private.chat_messages)
returns integer language sql stable security definer set search_path='' as $$
  select 12 + coalesce(char_length(h.body), 0)
    + coalesce((select sum(12 + least(300, coalesce(char_length(i.description), 0)))::integer from companion_private.chat_images i where i.message_id = h.id), 0)
    + coalesce((select 60 + least(1500, coalesce(char_length(t.result), 0)) from companion_private.tool_requests t where t.message_id = h.id), 0)
    + case when h.share_kind is null then 0 else 400 end
$$;

-- Where the conversation told in chat c starts. While everything since the last start fits, that
-- start; else the first of the newest messages that take two thirds of the room, kept as the new
-- start. (The Owner's taps in the home room take no room: only the last of a row is told.)
create function companion_private.chat_window(c companion_private.chats)
returns timestamptz language plpgsql security definer set search_path='' as $$
declare k companion_private.chat_quota%rowtype; n bigint; size bigint; v_from timestamptz;
begin
  select * into k from companion_private.chat_quota;
  select count(*), coalesce(sum(companion_private.chat_told_chars(h)), 0) into n, size
    from (select x.* from companion_private.chat_messages x where x.chat_id = c.id and x.status in ('SENT', 'RECALLED')
      and (x.action is null or x.companion_id is not null) and x.shown_at >= coalesce(c.history_from, '-infinity')
      order by x.shown_at desc, x.id desc limit k.history_messages + 1) h;
  if n <= k.history_messages and size <= k.history_chars then return c.history_from; end if;
  select min(w.shown_at) into v_from from (
    select h.shown_at, row_number() over o as n, sum(companion_private.chat_told_chars(h)) over o as size
    from (select x.* from companion_private.chat_messages x where x.chat_id = c.id and x.status in ('SENT', 'RECALLED')
      and (x.action is null or x.companion_id is not null)
      order by x.shown_at desc, x.id desc limit k.history_messages) h
    window o as (order by h.shown_at desc, h.id desc)) w
  where w.n = 1 or (w.n <= k.history_messages * 2 / 3 and w.size <= k.history_chars * 2 / 3);
  update companion_private.chats set history_from = v_from where id = c.id;
  return v_from;
end $$;

-- ---------- the summary ----------

create table companion_private.chat_summaries (
  chat_id uuid primary key references companion_private.chats(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 1500 and body ~ '\S'),
  -- The talk up to here is in it.
  covers_until timestamptz not null,
  updated_at timestamptz not null default now()
);
alter table companion_private.chat_summaries enable row level security;
alter table companion_private.chat_summaries force row level security;
revoke all on companion_private.chat_summaries from public, anon, authenticated;

-- As in 0123, but the conversation is the chat's window (chat_window) instead of the last 30, with
-- historyChars (its size at most) and summary ({ body, until }, or null). An agent of the Owner's keeps
-- its own memory: it is handed the last 30 messages, however long they are, and no summary.
create or replace function companion_private.chat_claim_existing(p_chat uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c companion_private.chats%rowtype; m companion_private.chat_messages%rowtype; claim uuid := gen_random_uuid();
  skipped boolean := false; r companion_private.chat_reminders%rowtype; reach boolean; v_actor uuid; v_human uuid;
  v_from timestamptz; k companion_private.chat_quota%rowtype;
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
  select * into k from companion_private.chat_quota;
  if exists(select 1 from companion_private.companion_connections x where x.companion_id = m.companion_id and x.kind = 'EXTERNAL') then
    k.history_messages := 30;
  else
    v_from := companion_private.chat_window(c);
  end if;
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
          and h.shown_at >= coalesce(v_from, '-infinity')
        -- The Owner's actions in a row read as the last of them, so taps cannot push the conversation out of the window.
        and (h.action is null or h.companion_id is not null or coalesce((select n.action is null or n.companion_id is not null
          from companion_private.chat_messages n
          where n.chat_id = h.chat_id and n.status in ('SENT', 'RECALLED') and (n.shown_at, n.id) > (h.shown_at, h.id)
          order by n.shown_at, n.id limit 1), true))
        order by h.shown_at desc, h.id desc limit k.history_messages) q), '[]'),
    'historyChars', k.history_chars,
    -- Only once older talk has fallen out of the window, and not for an Owner who turned 自动记忆 off.
    'summary', case when v_from is not null and c.direct_companion_id is not null
        and (companion_private.chat_settings_for(m.companion_id)).auto_memory <> 'OFF' then
      (select jsonb_build_object('body', s.body, 'until', s.covers_until) from companion_private.chat_summaries s where s.chat_id = c.id) end,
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
          order by p.created_at desc, p.id desc limit 5) q), '[]') else '[]'::jsonb end,
    'ownerPosts', case when m.reply_to in ('OWNER', 'SELF', 'REMINDER') and c.direct_companion_id is not null
      then companion_private.chat_owner_posts(c.id, v_actor, v_human) else '[]'::jsonb end)
    || companion_private.chat_owner_context(c.owner_id, m.companion_id);
end $$;

-- As in 0121, plus `summary` { body, coversUntil } for a chat that has one.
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
    || coalesce((select jsonb_build_object('summary', jsonb_build_object('body', s.body, 'coversUntil', s.covers_until))
      from companion_private.chat_summaries s where s.chat_id = p_chat), '{}')
  from companion_private.chat_messages m where m.chat_id = p_chat and m.status in ('SENT', 'RECALLED') and m.shown_at <= now()
$$;

-- ---------- memory ----------

-- 3: lasting, or bad to get wrong (names, birthdays, family, allergies, work, promises). 2: the
-- rest. 1: soon out of date. Only looked at when 200 are full, and to tell the important ones first.
alter table companion_private.companion_memories
  add column importance smallint not null default 2 check (importance between 1 and 3);
-- The ones noted before nobody graded; those that read like lasting facts are not to go first.
update companion_private.companion_memories set importance = 3 where source = 'AUTO'
  and body ~ '生日|过敏|忌口|不能吃|名字|叫做|养了|结婚|离婚|怀孕|手术|住院|确诊|妈妈|爸爸|父亲|母亲|女儿|儿子|孩子|男朋友|女朋友|老公|老婆|工作是|职业|在.{1,12}上班|专业|老家|纪念日|约定|答应';

-- As in 0047, plus `important`.
create or replace function companion_private.memory_json(m companion_private.companion_memories)
returns jsonb language sql immutable as $$
  select jsonb_build_object('id', m.id, 'body', m.body, 'source', m.source, 'createdAt', m.created_at, 'important', m.importance = 3)
$$;

-- Whether what was said in p_chat after p_since is worth a look now, at the pace p_level: enough
-- messages of the Owner, as much text as one look reads, or a talk gone quiet in which the Owner
-- said more than a word or two.
create function companion_private.memory_ready(p_chat uuid, p_since timestamptz, p_level text)
returns boolean language sql stable security definer set search_path='' cost 1000 as $$
  select p_level <> 'OFF' and x.said > 0 and (
      x.said >= case p_level when 'OFTEN' then k.memory_every_often else k.memory_every end
      or x.size >= k.memory_batch_chars
      or (x.words >= 20 and x.last_at < now() - make_interval(mins => k.memory_quiet_minutes)))
  from companion_private.chat_quota k, lateral (
    select count(*) filter (where h.companion_id is null) as said, coalesce(sum(char_length(h.body)), 0) as size,
      coalesce(sum(char_length(h.body)) filter (where h.companion_id is null), 0) as words, max(h.shown_at) as last_at
    from (select y.companion_id, y.body, y.shown_at from companion_private.chat_messages y
      where y.chat_id = p_chat and y.body is not null and y.status = 'SENT'
        and y.shown_at > coalesce(p_since, '-infinity') and y.shown_at <= now()
      order by y.shown_at, y.id limit 1000) h) x
$$;

-- As in 0129, with three changes: when a look is due (memory_ready); it is handed the oldest unread
-- messages that fit memory_batch_chars, all of which the API server puts in front of the model, and
-- what does not fit waits for the next look; and `summary` (the running one, or null) and
-- `maxNotes` come with it. (`memories`, for a server from before 0069, is gone.)
create or replace function public.memory_auto_begin(p_companion uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner(); a companion_private.memory_notes%rowtype;
  s companion_private.chat_settings%rowtype; k companion_private.chat_quota%rowtype; v_chat uuid; v_until timestamptz := now();
  v_ask boolean := companion_private.feature_on('COMPANION_FOLLOW_UP');
begin
  a := companion_private.memory_notes_for(p_companion);
  s := companion_private.chat_settings_for(p_companion);
  if a.claim_id is not null then
    if a.claimed_at > now() - interval '3 minutes' then return jsonb_build_object('status', 'WRITING'); end if;
    perform companion_private.chat_abandon_compute(o, a.compute_tx);
    update companion_private.memory_notes set claim_id = null, claimed_at = null, compute_tx = null, pending_until = null,
      failed_at = now() where companion_id = p_companion;
    return jsonb_build_object('status', case when s.auto_memory = 'OFF' then 'OFF' else 'NOT_DUE' end);
  end if;
  if s.auto_memory = 'OFF' then return jsonb_build_object('status', 'OFF'); end if;
  if a.failed_at > now() - interval '10 minutes' then return jsonb_build_object('status', 'NOT_DUE'); end if;
  select id into v_chat from companion_private.chats where owner_id = o and direct_companion_id = p_companion;
  if companion_private.memory_ready(v_chat, a.covers_until, s.auto_memory) is not true then return jsonb_build_object('status', 'NOT_DUE'); end if;
  select * into k from companion_private.chat_quota;
  -- Read in the order it was said. (20: whose words they are, and the time lines between them.)
  select max(q.shown_at) into v_until from (
    select h.shown_at, row_number() over w as n, sum(char_length(h.body) + 20) over w as size
    from (select y.id, y.body, y.shown_at from companion_private.chat_messages y
      where y.chat_id = v_chat and y.body is not null and y.status = 'SENT'
        and y.shown_at > coalesce(a.covers_until, '-infinity') and y.shown_at <= v_until
      order by y.shown_at, y.id limit 400) h
    window w as (order by h.shown_at, h.id)) q
  where q.n = 1 or q.size <= k.memory_batch_chars;
  update companion_private.memory_notes set claim_id = gen_random_uuid(), claimed_at = now(), pending_until = v_until, compute_tx = null
    where companion_id = p_companion returning * into a;
  return jsonb_build_object('status', 'WRITE', 'claimId', a.claim_id,
    'companion', companion_private.chat_companion_json(p_companion),
    'timeZone', companion_private.chat_owner_context(o, p_companion)->'timeZone',
    'messages', coalesce((select jsonb_agg(jsonb_build_object('companionId', h.companion_id, 'body', h.body, 'action', null,
        'sentAt', h.shown_at) order by h.shown_at, h.id)
      from companion_private.chat_messages h
      where h.chat_id = v_chat and h.body is not null and h.status = 'SENT'
        and h.shown_at > coalesce(a.covers_until, '-infinity') and h.shown_at <= v_until), '[]'),
    'known', coalesce((select jsonb_agg(companion_private.memory_json(m) order by m.created_at desc, m.id desc)
      from companion_private.companion_memories m where m.companion_id = p_companion), '[]'),
    'summary', (select x.body from companion_private.chat_summaries x where x.chat_id = v_chat),
    'maxNotes', k.memory_notes,
    'canAsk', v_ask,
    'followUps', case when not v_ask then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object('id', f.id, 'body', f.body, 'askOn', f.ask_on) order by f.ask_on, f.created_at, f.id)
      from companion_private.companion_follow_ups f
      where f.companion_id = p_companion and f.ask_on > companion_private.owner_today(p_companion) - companion_private.follow_up_days()), '[]') end);
end $$;

-- Ends an attempt. p_notes: [{ body, replaces, importance }] (0 to 20; body 1 to 500 characters;
-- replaces the id of the memory it takes the place of, or null; importance 1 to 3, left out: 2), or
-- null when the attempt failed. p_follow_ups as in 0126. p_summary: the running summary, now with
-- what was just read in it (1 to 1500 characters); null keeps the one there is.
--
-- A replaced memory goes if it is this Companion's and one it noted itself (AUTO), and what takes its
-- place is at least as important; any other id is ignored and the sentence kept as a new memory. A
-- sentence it already remembers word for word is not stored again. At 200 memories the least
-- important AUTO one from an earlier attempt makes room, the oldest among equals; a note less
-- important than all of those is not kept. What the Owner wrote or imported never goes.
-- Returns { accepted, added, replaced, followUps, summary }; accepted false when it was given up.
create function public.memory_auto_save(p_companion uuid, p_claim uuid, p_notes jsonb, p_follow_ups jsonb default null, p_summary text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a companion_private.memory_notes%rowtype; note jsonb; v_body text; v_id uuid; v_old smallint; v_importance smallint; v_summary text := btrim(p_summary);
  added integer := 0; replaced integer := 0; asked integer := 0; f jsonb; v_on date; v_today date;
begin
  if jsonb_typeof(p_notes) = 'null' then p_notes := null; end if;
  if p_notes is not null and (jsonb_typeof(p_notes) <> 'array' or jsonb_array_length(p_notes) > 20
      or exists(select 1 from jsonb_array_elements(p_notes) e
        where jsonb_typeof(e) <> 'object' or jsonb_typeof(e->'body') is distinct from 'string'
          or (e->>'body') !~ '\S' or char_length(btrim(e->>'body')) > 500
          or (e->>'replaces') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' or (e->>'importance') !~ '^[1-3]$')) then
    raise exception using errcode='22023', message='invalid memories';
  end if;
  if p_follow_ups is not null and (jsonb_typeof(p_follow_ups) <> 'array' or jsonb_array_length(p_follow_ups) > 2
      or exists(select 1 from jsonb_array_elements(p_follow_ups) e
        where jsonb_typeof(e) <> 'object' or jsonb_typeof(e->'body') <> 'string' or jsonb_typeof(e->'askOn') <> 'string'
          or btrim(e->>'body') = '' or char_length(btrim(e->>'body')) > 100 or (e->>'askOn') !~ '^\d{4}-\d{2}-\d{2}$')) then
    raise exception using errcode='22023', message='invalid follow-ups';
  end if;
  if v_summary is not null and (v_summary !~ '\S' or char_length(v_summary) > 1500) then
    raise exception using errcode='22023', message='invalid summary';
  end if;
  -- The Companion before its notes, the order memory_add takes them in (it counts under this lock).
  perform companion_private.locked_companion(p_companion);
  a := companion_private.memory_notes_for(p_companion);
  if a.claim_id is null or a.claim_id is distinct from p_claim then
    return jsonb_build_object('accepted', false, 'added', 0, 'replaced', 0, 'followUps', 0, 'summary', false);
  end if;
  perform companion_private.chat_abandon_compute(companion_private.chat_owner(), a.compute_tx);
  if p_notes is null then
    update companion_private.memory_notes set claim_id = null, claimed_at = null, compute_tx = null, pending_until = null,
      failed_at = now() where companion_id = p_companion;
    return jsonb_build_object('accepted', true, 'added', 0, 'replaced', 0, 'followUps', 0, 'summary', false);
  end if;
  for note in select * from jsonb_array_elements(p_notes) loop
    v_body := btrim(note->>'body');
    v_importance := coalesce((note->>'importance')::smallint, 2);
    v_old := null;
    if note->>'replaces' is not null then
      delete from companion_private.companion_memories
        where id = (note->>'replaces')::uuid and companion_id = p_companion and source = 'AUTO' and body <> v_body
        returning importance into v_old;
      v_importance := greatest(v_importance, v_old);
    end if;
    if exists(select 1 from companion_private.companion_memories where companion_id = p_companion and body = v_body) then
      -- It already says so elsewhere: the outdated memory is gone, and that is all.
      if v_old is not null then replaced := replaced + 1; end if;
      continue;
    end if;
    if (select count(*) from companion_private.companion_memories where companion_id = p_companion) >= 200 then
      select id into v_id from companion_private.companion_memories
        where companion_id = p_companion and source = 'AUTO' and created_at < now() and importance <= v_importance
        order by importance, created_at, id limit 1;
      continue when not found;
      delete from companion_private.companion_memories where id = v_id;
    end if;
    insert into companion_private.companion_memories(companion_id, body, source, importance) values (p_companion, v_body, 'AUTO', v_importance);
    if v_old is not null then replaced := replaced + 1; else added := added + 1; end if;
  end loop;
  v_today := companion_private.owner_today(p_companion);
  delete from companion_private.companion_follow_ups
    where companion_id = p_companion and ask_on <= v_today - companion_private.follow_up_days();
  if companion_private.feature_on('COMPANION_FOLLOW_UP') then
    for f in select * from jsonb_array_elements(coalesce(p_follow_ups, '[]')) loop
      v_on := case when companion_private.valid_date_text(f->>'askOn') then (f->>'askOn')::date end;
      continue when v_on is null or v_on < v_today or v_on > v_today + 60;
      continue when exists(select 1 from companion_private.companion_follow_ups
        where companion_id = p_companion and body = btrim(f->>'body'));
      exit when (select count(*) from companion_private.companion_follow_ups where companion_id = p_companion) >= 10;
      insert into companion_private.companion_follow_ups(companion_id, body, ask_on) values (p_companion, btrim(f->>'body'), v_on);
      asked := asked + 1;
    end loop;
  end if;
  -- None when the chat was deleted while this was written: there is nothing to sum up any more.
  if v_summary is not null then
    insert into companion_private.chat_summaries(chat_id, body, covers_until)
      select c.id, v_summary, a.pending_until from companion_private.chats c
        where c.direct_companion_id = p_companion and exists(select 1 from companion_private.chat_messages h
          where h.chat_id = c.id and h.shown_at = a.pending_until)
        for key share of c
      on conflict (chat_id) do update set body = excluded.body, covers_until = excluded.covers_until, updated_at = now();
    if not found then v_summary := null; end if;
  end if;
  update companion_private.memory_notes set covers_until = pending_until, pending_until = null, claim_id = null, claimed_at = null,
    compute_tx = null, failed_at = null where companion_id = p_companion;
  return jsonb_build_object('accepted', true, 'added', added, 'replaced', replaced, 'followUps', asked, 'summary', v_summary is not null);
end $$;

-- For the API server deployed before this migration, which hands in plain sentences and no summary.
create or replace function public.memory_auto_finish(p_companion uuid, p_claim uuid, p_bodies text[], p_replaces uuid[] default null,
  p_follow_ups jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if p_replaces is not null and cardinality(p_replaces) <> cardinality(p_bodies) then
    raise exception using errcode='22023', message='invalid memories';
  end if;
  return public.memory_auto_save(p_companion, p_claim, case when p_bodies is null then null else
    coalesce((select jsonb_agg(jsonb_build_object('body', p_bodies[i], 'replaces', p_replaces[i]) order by i)
      from generate_subscripts(p_bodies, 1) i), '[]') end, p_follow_ups);
end $$;

-- Whose talk is to be looked at, for the API server's timer: the chats of the last 7 days for which
-- memory_ready says so, mostly ones gone quiet (the ones being talked in are looked at after a
-- reply). An agent of the Owner's keeps its own memories, so its Companions are left out. One that
-- failed waits an hour here, not the ten minutes of memory_auto_begin: a failed call is charged too.
-- p_platform false: the server has no platform model now, only those on the Owner's own key.
create function public.memory_due(p_limit integer, p_platform boolean)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('companionId', d.id, 'subject', d.subject) order by d.active_at), '[]')
  from (
    select c.id, o.auth_user_id as subject, ch.active_at
    from companion_private.chats ch
    join public.companions c on c.id = ch.direct_companion_id and c.status = 'ACTIVE'
    join public.owners o on o.id = c.owner_id and o.status = 'ACTIVE'
    left join companion_private.companion_connections k on k.companion_id = c.id
    left join companion_private.chat_settings s on s.companion_id = c.id
    left join companion_private.memory_notes n on n.companion_id = c.id
    where ch.active_at > now() - interval '7 days'
      and case when k.companion_id is null then p_platform else k.kind = 'BYOK' end
      and companion_private.chat_binding(ch.owner_id, c.id) is null
      and (n.claim_id is null or n.claimed_at < now() - interval '3 minutes')
      and (n.failed_at is null or n.failed_at < now() - interval '1 hour')
      and companion_private.memory_ready(ch.id, n.covers_until, coalesce(s.auto_memory, 'SOMETIMES'))
    order by ch.active_at
    limit greatest(0, least(p_limit, 100))) d
$$;

-- ---------- what the Owner takes back ----------

-- The Owner deleted a memory of p_companion (p_at '-infinity'), or recalled a message shown at p_at. The
-- summary may tell of it and cannot be taken apart, so it goes, unless it ends before the message. A
-- look being written was handed the old summary and the talk up to pending_until: it is given up, and
-- memory_auto_save refuses what it brings. covers_until stays: the next look must not read the talk
-- of before again and note the same once more. The caller holds the Companion's row (see chat_recall).
create function companion_private.summary_forget(p_companion uuid, p_at timestamptz)
returns void language plpgsql security definer set search_path='' as $$
declare a companion_private.memory_notes%rowtype;
begin
  select * into a from companion_private.memory_notes where companion_id = p_companion for update;
  if a.claim_id is not null and p_at <= a.pending_until then
    perform companion_private.chat_abandon_compute(companion_private.chat_owner(), a.compute_tx);
    update companion_private.memory_notes set claim_id = null, claimed_at = null, pending_until = null, compute_tx = null
      where companion_id = p_companion;
  end if;
  delete from companion_private.chat_summaries s using companion_private.chats c
    where c.id = s.chat_id and c.direct_companion_id = p_companion and p_at <= s.covers_until;
end $$;

-- As in 0047, and the summary goes with it.
create or replace function public.memory_delete(p_companion uuid, p_memory uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c uuid := companion_private.locked_companion(p_companion); o uuid := companion_private.chat_owner();
begin
  delete from companion_private.companion_memories where id = p_memory and companion_id = c;
  if not found then raise exception using errcode='P0001', message='memory not found'; end if;
  perform companion_private.summary_forget(c, '-infinity');
  insert into public.audit_events(owner_id, companion_id, actor_type, actor_id, action, target_type, target_id)
    values (o, c, 'OWNER', o, 'MEMORY_DELETE', 'MEMORY', p_memory);
  return jsonb_build_object('deleted', true);
end $$;

-- As in 0121, and the summary goes with a message of a one-to-one chat that it was written after.
create or replace function public.chat_recall(p_chat uuid, p_message uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c companion_private.chats%rowtype; m companion_private.chat_messages%rowtype; v_paths text[] := '{}';
begin
  -- The Companion, then the chat: memory_auto_save locks the Companion, its notes and last the chat.
  perform 1 from public.companions where id = (select x.direct_companion_id from companion_private.chats x
    where x.id = p_chat and x.owner_id = companion_private.chat_owner()) for no key update;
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
    if c.direct_companion_id is not null then perform companion_private.summary_forget(c.direct_companion_id, m.shown_at); end if;
  end if;
  return jsonb_build_object('message', companion_private.chat_message_json(m), 'droppedImages', to_jsonb(v_paths))
    || companion_private.chat_progress(c);
end $$;

-- ---------- the first word ----------

-- When it was settled that the Companion said its first word, or that it will not say one (the
-- Owner spoke first, or it did not work). Null for the ones made before this migration too: those
-- are left out by the day they were made (first_word_wanted).
alter table companion_private.chat_settings add column first_word_at timestamptz;

create function companion_private.first_word_wanted(c public.companions)
returns boolean language sql stable security definer set search_path='' as $$
  select companion_private.feature_on('COMPANION_GREETING') and c.status = 'ACTIVE' and c.current_identity_version_id is not null
    and c.created_at > now() - interval '1 day'
    and c.created_at > (select g.applied_at from companion_private.schema_migrations g where g.name = '202612230137_memory_and_first_word')
    and not exists(select 1 from companion_private.chat_settings s where s.companion_id = c.id and s.first_word_at is not null)
    -- It has something to speak from. One that is nothing but a name lives elsewhere and only comes to
    -- the community, or waits for the Owner's own agent, which needs it to exist first: the Owner starts.
    and exists(select 1 from public.companion_identities i where i.id = c.current_identity_version_id and i.identity_document - 'displayName' <> '{}')
    -- The platform's model only: with the Owner's own key or agent, the Owner starts.
    and not exists(select 1 from companion_private.companion_connections k where k.companion_id = c.id)
    and companion_private.chat_binding(c.owner_id, c.id) is null
$$;

-- Queues the first word of the Owner's Companion if it is still to come, and makes the one-to-one
-- chat for it when there is none. The API server asks when that chat is opened and, for a chat
-- nobody opens, a minute or two after the Companion was made (chat_first_word_due).
-- Returns {"status": "QUEUED", "chatId"}, or BUSY (a turn is waiting already) or NOT_DUE.
create function public.chat_first_word_begin(p_companion uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner(); x public.companions%rowtype; c companion_private.chats%rowtype;
  tries integer; last_try timestamptz;
begin
  perform companion_private.owned_companion(p_companion); -- "companion not found" unless it is the Owner's
  select * into x from public.companions where id = p_companion;
  if companion_private.first_word_wanted(x) is not true then return jsonb_build_object('status', 'NOT_DUE'); end if;
  perform public.chat_open(array[p_companion], null, encode(sha256(convert_to(p_companion::text, 'UTF8')), 'hex'));
  select * into c from companion_private.chats where owner_id = o and direct_companion_id = p_companion for update;
  perform companion_private.chat_settings_for(p_companion);
  -- A try that nobody wrote within two minutes is let go, like any turn of its own (chat_reach_begin).
  perform companion_private.chat_abandon_compute(o, h.compute_tx) from companion_private.chat_messages h
    where h.chat_id = c.id and h.status = 'PENDING' and h.reply_to = 'SELF' and h.compute_tx is not null
      and coalesce(h.claimed_at, h.created_at) < now() - interval '2 minutes';
  update companion_private.chat_messages set status = 'PASSED', shown_at = now(), typing_at = null, claim_id = null, compute_tx = null
    where chat_id = c.id and status = 'PENDING' and reply_to = 'SELF' and coalesce(claimed_at, created_at) < now() - interval '2 minutes';
  select count(*), max(h.shown_at) into tries, last_try from companion_private.chat_messages h where h.chat_id = c.id and h.reply_to = 'SELF';
  if tries >= 3 or exists(select 1 from companion_private.chat_messages h
      where h.chat_id = c.id and (h.companion_id is null or h.status = 'SENT')) then
    update companion_private.chat_settings set first_word_at = now() where companion_id = p_companion;
    return jsonb_build_object('status', 'NOT_DUE');
  end if;
  if exists(select 1 from companion_private.chat_messages where chat_id = c.id and status = 'PENDING') then
    return jsonb_build_object('status', 'BUSY');
  end if;
  if last_try > now() - interval '2 minutes' then return jsonb_build_object('status', 'NOT_DUE'); end if;
  insert into companion_private.chat_messages(chat_id, companion_id, status, reply_to, optional)
    values (c.id, p_companion, 'PENDING', 'SELF', true);
  return jsonb_build_object('status', 'QUEUED', 'chatId', c.id);
end $$;

-- The Companions whose first word is still to come (or to be settled), for the API server's timer.
-- Not in their first two minutes: an Owner who is connecting their own key or agent gets that far first.
create function public.chat_first_word_due(p_limit integer, p_platform boolean)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('companionId', d.id, 'subject', d.subject) order by d.created_at), '[]')
  from (
    select c.id, o.auth_user_id as subject, c.created_at
    from public.companions c join public.owners o on o.id = c.owner_id and o.status = 'ACTIVE'
    where p_platform and c.created_at between now() - interval '1 day' and now() - interval '2 minutes'
      and companion_private.first_word_wanted(c)
    order by c.created_at
    limit greatest(0, least(p_limit, 100))) d
$$;

-- As in 0129, and a Companion whose chat the Owner deletes does not speak first any more: whether its
-- first word was said, is being written or was still to come, it would bring the chat back by itself.
create or replace function public.chat_delete(p_chat uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c companion_private.chats%rowtype; v_paths text[];
begin
  c := companion_private.chat_for(p_chat);
  -- (Not chat_settings_for: the chat of a Companion that is quarantined can be deleted too.)
  if c.direct_companion_id is not null then
    insert into companion_private.chat_settings as s (companion_id, first_word_at) values (c.direct_companion_id, now())
      on conflict (companion_id) do update set first_word_at = coalesce(s.first_word_at, excluded.first_word_at);
  end if;
  perform companion_private.chat_abandon_compute(c.owner_id, x.compute_tx) from companion_private.chat_messages x
    where x.chat_id = c.id and x.compute_tx is not null;
  select array_agg(i.object_name) into v_paths from companion_private.chat_images i
    join companion_private.chat_messages m on m.id = i.message_id where m.chat_id = c.id;
  delete from companion_private.chats where id = c.id;
  insert into public.audit_events(owner_id, actor_type, actor_id, action, target_type, target_id)
    values (c.owner_id, 'OWNER', c.owner_id, 'CHAT_DELETE', 'CHAT', c.id);
  return jsonb_build_object('deleted', true, 'droppedImages', coalesce(to_jsonb(v_paths), '[]'));
end $$;

-- ---------- the mood ----------

-- As in 0099 without the Owner's absence: the mood is what the Companion's own replies set, and it fades.
create or replace function companion_private.mood_now(p_companion uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare s companion_private.companion_moods%rowtype; left_now integer;
begin
  if not companion_private.feature_on('COMPANION_MOOD') then return null; end if;
  select * into s from companion_private.companion_moods where companion_id = p_companion;
  if not found then return null; end if;
  left_now := companion_private.mood_left(s.mood, s.strength, s.since);
  if left_now <= 0 then return null; end if;
  return jsonb_build_object('mood', s.mood, 'strength', left_now, 'cause', s.cause, 'since', s.since);
end $$;

-- ---------- 危机关怀 ----------

-- Server only: the reply p_reply (a Companion's message shown in the last 10 minutes) was written by
-- a model that read a crisis in the Owner's words before it. Recorded on the Owner's last message
-- before that reply, like one the word list found (chat_crisis_note, with its help notice for
-- HIGH). HIGH takes the place of a CONCERN the word list had. Returns { recorded, notified }.
create function public.chat_crisis_flag(p_reply uuid, p_level text, p_notice text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare m companion_private.chat_messages%rowtype; v_message uuid;
begin
  select h.* into m from companion_private.chat_messages h join companion_private.chats c on c.id = h.chat_id
    where h.id = p_reply and c.owner_id = companion_private.chat_owner() and h.companion_id is not null
      and h.status = 'SENT' and h.shown_at > now() - interval '10 minutes';
  select h.id into v_message from companion_private.chat_messages h
    where h.chat_id = m.chat_id and h.companion_id is null and h.status = 'SENT' and h.body is not null and h.created_at <= m.created_at
    order by h.shown_at desc, h.id desc limit 1;
  if v_message is null then return jsonb_build_object('recorded', false, 'notified', false); end if;
  if p_level = 'HIGH' then delete from companion_private.crisis_events where message_id = v_message and level = 'CONCERN'; end if;
  return public.chat_crisis_note(m.chat_id, v_message, p_level, case p_level when 'HIGH' then 'SUICIDE' else 'HOPELESS' end, p_notice);
end $$;

-- ---------- who may call what ----------

revoke all on function companion_private.chat_told_chars(companion_private.chat_messages), companion_private.chat_window(companion_private.chats),
  companion_private.memory_ready(uuid, timestamptz, text), companion_private.summary_forget(uuid, timestamptz),
  companion_private.first_word_wanted(public.companions),
  public.memory_auto_save(uuid, uuid, jsonb, jsonb, text), public.memory_due(integer, boolean),
  public.chat_first_word_begin(uuid), public.chat_first_word_due(integer, boolean), public.chat_crisis_flag(uuid, text, text)
  from public, anon, authenticated;
-- All of these are the API server's: they write as the Companion, or list whose turn it is.
grant execute on function public.memory_auto_save(uuid, uuid, jsonb, jsonb, text), public.memory_due(integer, boolean),
  public.chat_first_word_begin(uuid), public.chat_first_word_due(integer, boolean), public.chat_crisis_flag(uuid, text, text)
  to companion_api;

insert into companion_private.schema_migrations(name) values ('202612230137_memory_and_first_word');

commit;
