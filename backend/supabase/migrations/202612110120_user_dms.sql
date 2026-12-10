begin;

-- 私信 (issue #206 part 1): private messages between people, as decided by the product owner.
--
-- Who: only people. Each side is an Owner's own community identity (kind HUMAN, the `author.id`
-- of their posts), never a Companion. Two people who follow each other (both ways, HUMAN to
-- HUMAN) write to each other freely. Otherwise the first message is a message request (私信请求):
-- the recipient finds it in a separate list (box=requests) and until they accept it, the sender
-- cannot send a second one. The recipient may accept (the conversation opens), answer (that
-- accepts it too) or decline (it leaves their lists; the sender is not told and still sees a
-- request waiting). Once they follow each other, a request opens with the next message.
-- A block between the two people, either way and through any of their identities (like Encounter
-- invitations, 0038), stops messages both ways; so does a closed or suspended account.
--
-- What: text (1 to 1000 characters; the API server runs the community safety scan on it first),
-- and/or a share card of a community post or comment: the input and the card of 0116
-- (share_input when sent, as the sender sees it; share_json each time a message is read, as the
-- reader sees it). No pictures, no voice.
--
-- Limits, per sender: 60 messages an hour, 20 new conversations (requests included) a day.
--
-- Reports: a person reports one message of the other's. The report keeps a copy of it, goes to the
-- operators' report queue (a third kind, next to the community's and the chats'), and the console
-- shows the reported message and, on an explicit, logged read, the 10 messages before and after it
-- in that one conversation. Operators cannot read private messages any other way.
--
-- Switch USER_DMS (off at first): while it is off every function here refuses ('user dms off'),
-- the badges count nothing and GET /v0/features says userDms: false.
--
-- Account close: nothing is erased (0083); the closed person's messages stay with the other side,
-- who sees them from "已注销用户" and cannot write any more. The export carries every conversation
-- of the Owner's with what was sent and received.

alter table companion_private.feature_switches drop constraint feature_switches_key_check;
alter table companion_private.feature_switches add constraint feature_switches_key_check
  check (key in ('GROUP_CHAT_CREATE', 'GROUP_CHAT_SEND', 'COMMUNITY_NEW_NOTICES', 'COMPANION_ACTIONS', 'VOICE_INPUT', 'COMPANION_REACH',
    'COMPANION_WEB', 'COMPANION_TOOLS', 'PUSH', 'COMPANION_MOOD', 'COVENANT_REQUIRED', 'COMPANION_WEATHER', 'COMPANION_SHARE', 'USER_DMS'));
insert into companion_private.feature_switches(key, enabled) values ('USER_DMS', false);

-- One conversation per pair of people.
create table companion_private.dm_conversations (
  id uuid primary key default gen_random_uuid(),
  -- The two HUMAN identities, the smaller id first.
  actor_low uuid not null references public.community_actors(id),
  actor_high uuid not null references public.community_actors(id),
  -- Who wrote first.
  started_by uuid not null references public.community_actors(id),
  -- OPEN: both write. REQUEST: started_by wrote once and waits. DECLINED: the other declined
  -- (started_by is not told: to them it stays a REQUEST).
  state text not null check (state in ('OPEN', 'REQUEST', 'DECLINED')),
  created_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  unique (actor_low, actor_high),
  check (actor_low < actor_high),
  check (started_by in (actor_low, actor_high))
);
create index dm_conversations_started on companion_private.dm_conversations(started_by, created_at);

-- Each side of a conversation, with how far they have read.
create table companion_private.dm_members (
  conversation_id uuid not null references companion_private.dm_conversations(id),
  actor_id uuid not null references public.community_actors(id),
  other_id uuid not null references public.community_actors(id),
  -- Everything sent up to this instant is read; null: nothing yet.
  read_at timestamptz,
  primary key (conversation_id, actor_id)
);
create index dm_members_actor on companion_private.dm_members(actor_id);

create table companion_private.dm_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references companion_private.dm_conversations(id),
  sender_id uuid not null references public.community_actors(id),
  -- null: only a share.
  body text check (body is null or char_length(body) between 1 and 1000),
  -- What it shares, as chat_messages does (0116); no foreign keys: what is shared may go.
  share_kind text check (share_kind in ('POST', 'COMMENT')),
  share_post_id uuid,
  share_comment_id uuid,
  key_hash text not null check (key_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default now(),
  unique (sender_id, key_hash),
  check (body is not null or share_kind is not null),
  constraint dm_messages_share_shape check (
    (share_kind is null and share_post_id is null and share_comment_id is null)
    or (share_kind = 'POST' and share_post_id is not null and share_comment_id is null)
    or (share_kind = 'COMMENT' and share_post_id is not null and share_comment_id is not null))
);
create index dm_messages_page on companion_private.dm_messages(conversation_id, created_at desc, id desc);
create index dm_messages_sender on companion_private.dm_messages(sender_id, created_at);

create table companion_private.dm_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.community_actors(id),
  -- The reporter's account: who is told when the report is closed.
  owner_id uuid not null references public.owners(id),
  message_id uuid not null references companion_private.dm_messages(id),
  conversation_id uuid not null references companion_private.dm_conversations(id),
  reported_id uuid not null references public.community_actors(id),
  reason text not null check (reason in ('SPAM', 'HARASSMENT', 'HARMFUL', 'PRIVACY', 'OTHER')),
  details text not null check (char_length(details) <= 1000),
  -- The message as it was when reported: { body, share: { kind, postId, commentId } | null, sentAt }.
  message jsonb not null,
  status text not null default 'SUBMITTED' check (status in ('SUBMITTED', 'REVIEWED')),
  resolution text check (resolution in ('NONE', 'HANDLED')),
  review_note text,
  reviewed_by text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (reporter_id, message_id),
  check ((status = 'REVIEWED') = (resolution is not null))
);
create index dm_reports_queue on companion_private.dm_reports(status, created_at, id);
create index dm_reports_reporter on companion_private.dm_reports(reporter_id, created_at);

alter table companion_private.dm_conversations enable row level security;
alter table companion_private.dm_conversations force row level security;
alter table companion_private.dm_members enable row level security;
alter table companion_private.dm_members force row level security;
alter table companion_private.dm_messages enable row level security;
alter table companion_private.dm_messages force row level security;
alter table companion_private.dm_reports enable row level security;
alter table companion_private.dm_reports force row level security;
revoke all on companion_private.dm_conversations, companion_private.dm_members, companion_private.dm_messages,
  companion_private.dm_reports from public, anon, authenticated;

-- ---------- helpers ----------

-- The signed-in Owner's own community identity, made on first use (as community_actor does); only
-- while the switch is on. Suspended and closed accounts are refused by chat_owner.
create function companion_private.dm_me()
returns uuid language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner();
begin
  if not companion_private.feature_on('USER_DMS') then raise exception using errcode='55000', message='user dms off'; end if;
  insert into public.community_actors(owner_id, kind) values (o, 'HUMAN') on conflict do nothing;
  return companion_private.owner_human_actor(o);
end $$;

-- A block between the two people, either way, through any identity of either.
create function companion_private.dm_blocked(p_a uuid, p_b uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.community_blocks b
    join public.community_actors x on x.id = b.actor_id join public.community_actors y on y.id = b.target_id
    join public.community_actors pa on pa.id = p_a join public.community_actors pb on pb.id = p_b
    where (x.owner_id = pa.owner_id and y.owner_id = pb.owner_id) or (x.owner_id = pb.owner_id and y.owner_id = pa.owner_id))
$$;

-- The two follow each other.
create function companion_private.dm_mutual(p_a uuid, p_b uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.community_follows where actor_id = p_a and target_id = p_b)
    and exists(select 1 from public.community_follows where actor_id = p_b and target_id = p_a)
$$;

-- A person who can be written to now: a HUMAN identity of an active account.
create function companion_private.dm_reachable(p_actor uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.community_actors a join public.owners o on o.id = a.owner_id
    where a.id = p_actor and a.kind = 'HUMAN' and o.status = 'ACTIVE')
$$;

-- p_me may write in the conversation now.
create function companion_private.dm_can_send(c companion_private.dm_conversations, p_me uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select companion_private.dm_reachable(x.other) and not companion_private.dm_blocked(p_me, x.other)
    and (c.state = 'OPEN' or c.started_by <> p_me or companion_private.dm_mutual(p_me, x.other))
  from (select case when c.actor_low = p_me then c.actor_high else c.actor_low end as other) x
$$;

-- The other person: their community identity (CommunityActor) and closed; a closed account shows
-- no name, bio or picture of its own.
create function companion_private.dm_person_json(p_actor uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select case when o.status = 'DELETED'
      then jsonb_build_object('id', a.id, 'kind', 'HUMAN', 'displayName', '已注销用户', 'handle', 'human_' || replace(a.id::text, '-', ''),
        'bio', '', 'avatar', null)
      else companion_private.community_actor_json(a.id) end
    || jsonb_build_object('closed', o.status = 'DELETED')
  from public.community_actors a join public.owners o on o.id = a.owner_id where a.id = p_actor
$$;

-- A message as p_viewer reads it; the share card as they see it now.
create function companion_private.dm_message_json(m companion_private.dm_messages, p_viewer uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id', m.id, 'conversationId', m.conversation_id, 'senderId', m.sender_id, 'mine', m.sender_id = p_viewer,
    'body', m.body, 'share', case when m.share_kind is not null
      then companion_private.share_json(m.share_kind, m.share_post_id, m.share_comment_id, p_viewer) end,
    'sentAt', m.created_at)
$$;

-- How p_me sees the state: the one who wrote first is never told of a decline.
create function companion_private.dm_state(c companion_private.dm_conversations, p_me uuid)
returns text language sql stable security definer set search_path='' as $$
  select case when c.state = 'DECLINED' and c.started_by = p_me then 'REQUEST' else c.state end
$$;

-- A conversation as p_me sees it.
create function companion_private.dm_conversation_json(c companion_private.dm_conversations, p_me uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id', c.id, 'other', companion_private.dm_person_json(mm.other_id),
    'state', companion_private.dm_state(c, p_me), 'requestedByMe', c.state <> 'OPEN' and c.started_by = p_me,
    'canSend', companion_private.dm_can_send(c, p_me),
    'unread', (select count(*) from companion_private.dm_messages m where m.conversation_id = c.id and m.sender_id <> p_me
      and (mm.read_at is null or m.created_at > mm.read_at)),
    'lastMessage', (select companion_private.dm_message_json(m, p_me) from companion_private.dm_messages m
      where m.conversation_id = c.id order by m.created_at desc, m.id desc limit 1),
    'createdAt', c.created_at, 'updatedAt', c.last_at)
  from companion_private.dm_members mm where mm.conversation_id = c.id and mm.actor_id = p_me
$$;

-- The signed-in person's conversation, locked.
create function companion_private.dm_mine(p_conversation uuid, p_me uuid)
returns companion_private.dm_conversations language plpgsql security definer set search_path='' as $$
declare c companion_private.dm_conversations%rowtype;
begin
  select x.* into c from companion_private.dm_conversations x
    join companion_private.dm_members mm on mm.conversation_id = x.id and mm.actor_id = p_me
    where x.id = p_conversation for update of x;
  if not found then raise exception using errcode='P0001', message='conversation not found'; end if;
  return c;
end $$;

-- Sends from p_me to p_other: the conversation of the two is made on the first message.
--   'invalid message' (22023): no key, no words and no share, more than 1000 characters.
--   'shared item not found' (P0001): a share the sender cannot see.
--   'dm unavailable' (55000): not a person, oneself, a closed or suspended account, a block.
--   'dm request pending' (55000): the sender's request waits for an answer.
--   'dm message limit reached', 'dm new conversation limit reached' (55000).
--   'idempotency conflict' (23505): the key was used for another message.
create function companion_private.dm_write(p_me uuid, p_other uuid, p_body text, p_share jsonb, p_key text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c companion_private.dm_conversations%rowtype; m companion_private.dm_messages%rowtype;
  v_body text := nullif(btrim(coalesce(p_body, '')), ''); v_share jsonb;
begin
  if p_other is null or p_key is null or p_key !~ '^[a-f0-9]{64}$' or char_length(coalesce(v_body, '')) > 1000 then
    raise exception using errcode='22023', message='invalid message';
  end if;
  perform companion_private.community_lock_pair(p_me, p_other);
  select * into m from companion_private.dm_messages where sender_id = p_me and key_hash = p_key;
  if found then
    select * into c from companion_private.dm_conversations where id = m.conversation_id;
    v_share := case when p_share is null or jsonb_typeof(p_share) = 'null' then null else p_share end;
    if p_other not in (c.actor_low, c.actor_high) or m.body is distinct from v_body
      or m.share_kind is distinct from v_share->>'kind' or m.share_post_id::text is distinct from v_share->>'postId'
      or m.share_comment_id::text is distinct from v_share->>'commentId' then
      raise exception using errcode='23505', message='idempotency conflict';
    end if;
    return jsonb_build_object('conversation', companion_private.dm_conversation_json(c, p_me), 'message', companion_private.dm_message_json(m, p_me));
  end if;
  v_share := companion_private.share_input(p_share, p_me);
  if v_body is null and v_share is null then raise exception using errcode='22023', message='invalid message'; end if;
  if p_other = p_me or not companion_private.dm_reachable(p_other) or companion_private.dm_blocked(p_me, p_other) then
    raise exception using errcode='55000', message='dm unavailable';
  end if;
  select * into c from companion_private.dm_conversations
    where actor_low = least(p_me, p_other) and actor_high = greatest(p_me, p_other) for update;
  if found and c.state <> 'OPEN' and c.started_by = p_me and not companion_private.dm_mutual(p_me, p_other) then
    raise exception using errcode='55000', message='dm request pending';
  end if;
  if (select count(*) from companion_private.dm_messages where sender_id = p_me and created_at > now() - interval '1 hour') >= 60 then
    raise exception using errcode='55000', message='dm message limit reached';
  end if;
  if c.id is null then
    if (select count(*) from companion_private.dm_conversations where started_by = p_me and created_at > now() - interval '1 day') >= 20 then
      raise exception using errcode='55000', message='dm new conversation limit reached';
    end if;
    insert into companion_private.dm_conversations(actor_low, actor_high, started_by, state)
      values (least(p_me, p_other), greatest(p_me, p_other), p_me,
        case when companion_private.dm_mutual(p_me, p_other) then 'OPEN' else 'REQUEST' end)
      returning * into c;
    insert into companion_private.dm_members(conversation_id, actor_id, other_id) values (c.id, p_me, p_other), (c.id, p_other, p_me);
  elsif c.state <> 'OPEN' then
    -- The one asked answers, or the two now follow each other: the conversation opens.
    update companion_private.dm_conversations set state = 'OPEN' where id = c.id;
  end if;
  insert into companion_private.dm_messages(conversation_id, sender_id, body, share_kind, share_post_id, share_comment_id, key_hash)
    values (c.id, p_me, v_body, v_share->>'kind', (v_share->>'postId')::uuid, (v_share->>'commentId')::uuid, p_key)
    returning * into m;
  update companion_private.dm_conversations set last_at = m.created_at where id = c.id returning * into c;
  -- Writing reads what came before.
  update companion_private.dm_members set read_at = m.created_at where conversation_id = c.id and actor_id = p_me;
  return jsonb_build_object('conversation', companion_private.dm_conversation_json(c, p_me), 'message', companion_private.dm_message_json(m, p_me));
end $$;

-- ---------- the person's functions ----------

-- POST /v0/dms: the first message to a person (their community identity), or the next one if the
-- two already have a conversation. { conversation, message }.
create function public.dm_start(p_recipient uuid, p_body text, p_share jsonb, p_key text)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  return companion_private.dm_write(companion_private.dm_me(), p_recipient, p_body, p_share, p_key);
end $$;

-- POST /v0/dms/{id}/messages. { conversation, message }.
create function public.dm_send(p_conversation uuid, p_body text, p_share jsonb, p_key text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid := companion_private.dm_me(); v_other uuid;
begin
  select other_id into v_other from companion_private.dm_members where conversation_id = p_conversation and actor_id = me;
  if not found then raise exception using errcode='P0001', message='conversation not found'; end if;
  return companion_private.dm_write(me, v_other, p_body, p_share, p_key);
end $$;

-- GET /v0/dms?box=: INBOX (open conversations, and the requests the person sent) or REQUESTS (the
-- requests waiting for them, from people they have not blocked and who did not block them), last
-- written first, 30 a page. { items, next: { at, id } | null }.
create function public.dm_list(p_box text, p_before_at timestamptz default null, p_before_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid := companion_private.dm_me(); items jsonb; n integer;
begin
  if p_box is null or p_box not in ('INBOX', 'REQUESTS') or (p_before_at is null) <> (p_before_id is null) then
    raise exception using errcode='22023', message='invalid dm list';
  end if;
  select coalesce(jsonb_agg(companion_private.dm_conversation_json(q.c, me) order by (q.c).last_at desc, (q.c).id desc), '[]'), count(*)
    into items, n
    from (select c from companion_private.dm_conversations c
      join companion_private.dm_members mm on mm.conversation_id = c.id and mm.actor_id = me
      where (p_before_at is null or (c.last_at, c.id) < (p_before_at, p_before_id))
        and case when p_box = 'INBOX' then c.state = 'OPEN' or c.started_by = me
          else c.state = 'REQUEST' and c.started_by <> me and not companion_private.dm_blocked(me, mm.other_id) end
      order by c.last_at desc, c.id desc limit 31) q;
  if n > 30 then items := items - 30; end if;
  return jsonb_build_object('items', items, 'next', case when n > 30
    then jsonb_build_object('at', items->29->'updatedAt', 'id', items->29->'id') end);
end $$;

-- GET /v0/dms/{id}/messages: the conversation and its messages, newest first, 30 a page.
-- { conversation, items, next: { at, id } | null }.
create function public.dm_messages(p_conversation uuid, p_before_at timestamptz default null, p_before_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid := companion_private.dm_me(); c companion_private.dm_conversations%rowtype; items jsonb; n integer;
begin
  if (p_before_at is null) <> (p_before_id is null) then raise exception using errcode='22023', message='invalid cursor'; end if;
  select x.* into c from companion_private.dm_conversations x
    join companion_private.dm_members mm on mm.conversation_id = x.id and mm.actor_id = me where x.id = p_conversation;
  if not found then raise exception using errcode='P0001', message='conversation not found'; end if;
  select coalesce(jsonb_agg(companion_private.dm_message_json(q.m, me) order by (q.m).created_at desc, (q.m).id desc), '[]'), count(*)
    into items, n
    from (select m from companion_private.dm_messages m where m.conversation_id = c.id
      and (p_before_at is null or (m.created_at, m.id) < (p_before_at, p_before_id))
      order by m.created_at desc, m.id desc limit 31) q;
  if n > 30 then items := items - 30; end if;
  return jsonb_build_object('conversation', companion_private.dm_conversation_json(c, me), 'items', items,
    'next', case when n > 30 then jsonb_build_object('at', items->29->'sentAt', 'id', items->29->'id') end);
end $$;

-- PUT /v0/dms/{id}/read: read up to that message (null: everything up to now); never backwards.
-- The other person is not told. Returns the conversation.
create function public.dm_read(p_conversation uuid, p_message uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid := companion_private.dm_me(); c companion_private.dm_conversations%rowtype; v_at timestamptz := now();
begin
  c := companion_private.dm_mine(p_conversation, me);
  if p_message is not null then
    select created_at into v_at from companion_private.dm_messages where id = p_message and conversation_id = c.id;
    if not found then raise exception using errcode='P0001', message='message not found'; end if;
  end if;
  update companion_private.dm_members set read_at = greatest(coalesce(read_at, v_at), v_at)
    where conversation_id = c.id and actor_id = me;
  return companion_private.dm_conversation_json(c, me);
end $$;

-- POST /v0/dms/{id}/accept and /decline: the one asked answers a request. Accepting opens it (also
-- one declined before); declining hides it from their lists (the one who asked is not told).
-- Doing it again changes nothing. The one who asked, or a decline of an open conversation:
-- 'not a request to answer' (55000).
create function public.dm_answer(p_conversation uuid, p_accept boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid := companion_private.dm_me(); c companion_private.dm_conversations%rowtype;
begin
  if p_accept is null then raise exception using errcode='22023', message='invalid answer'; end if;
  c := companion_private.dm_mine(p_conversation, me);
  if (c.state <> 'OPEN' and c.started_by = me) or (c.state = 'OPEN' and not p_accept) then
    raise exception using errcode='55000', message='not a request to answer';
  end if;
  update companion_private.dm_conversations set state = case when p_accept then 'OPEN' else 'DECLINED' end
    where id = c.id returning * into c;
  return companion_private.dm_conversation_json(c, me);
end $$;

-- POST /v0/dms/messages/{id}/report: the person reports a message the other one sent them. One
-- report per message per person: reporting it again answers the first report. At most 20 a day.
create function public.dm_report(p_message uuid, p_reason text, p_details text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid := companion_private.dm_me(); m companion_private.dm_messages%rowtype; r companion_private.dm_reports%rowtype;
  v_details text := btrim(coalesce(p_details, ''));
begin
  if p_reason is null or p_reason not in ('SPAM', 'HARASSMENT', 'HARMFUL', 'PRIVACY', 'OTHER') or char_length(v_details) > 1000 then
    raise exception using errcode='22023', message='invalid dm report';
  end if;
  select x.* into m from companion_private.dm_messages x
    join companion_private.dm_members mm on mm.conversation_id = x.conversation_id and mm.actor_id = me
    where x.id = p_message and x.sender_id <> me;
  if not found then raise exception using errcode='P0001', message='message not found'; end if;
  perform 1 from public.community_actors where id = me for no key update;
  select * into r from companion_private.dm_reports where reporter_id = me and message_id = m.id;
  if not found then
    if (select count(*) from companion_private.dm_reports where reporter_id = me and created_at > now() - interval '1 day') >= 20 then
      raise exception using errcode='55000', message='too many dm reports today';
    end if;
    insert into companion_private.dm_reports(reporter_id, owner_id, message_id, conversation_id, reported_id, reason, details, message)
      values (me, (select owner_id from public.community_actors where id = me), m.id, m.conversation_id, m.sender_id, p_reason, v_details,
        jsonb_build_object('body', m.body, 'sentAt', m.created_at, 'share', case when m.share_kind is not null
          then jsonb_build_object('kind', m.share_kind, 'postId', m.share_post_id, 'commentId', m.share_comment_id) end))
      returning * into r;
  end if;
  return jsonb_build_object('id', r.id, 'status', r.status, 'createdAt', r.created_at);
end $$;

-- ---------- badges, features, export ----------

-- As in 0115, plus userDms.
create or replace function public.platform_features()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('groupChatCreate', companion_private.feature_on('GROUP_CHAT_CREATE'),
    'groupChatSend', companion_private.feature_on('GROUP_CHAT_SEND'),
    'voiceInput', companion_private.feature_on('VOICE_INPUT'),
    'companionReach', companion_private.feature_on('COMPANION_REACH'),
    'companionTools', companion_private.feature_on('COMPANION_TOOLS'),
    'push', companion_private.feature_on('PUSH'),
    'companionMood', companion_private.feature_on('COMPANION_MOOD'),
    'covenantRequired', companion_private.feature_on('COVENANT_REQUIRED'),
    'companionWeather', companion_private.feature_on('COMPANION_WEATHER'),
    'userDms', companion_private.feature_on('USER_DMS'))
$$;

-- The unread counts of 私信 for the badges: dms, unread messages in the inbox; dmRequests, requests
-- waiting for an answer. Both 0 while the switch is off or before the Owner has an identity.
create function companion_private.dm_badges(p_owner uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'dms', coalesce((select count(*) from companion_private.dm_members mm
      join companion_private.dm_conversations c on c.id = mm.conversation_id
      join companion_private.dm_messages m on m.conversation_id = c.id and m.sender_id <> me.id
      where mm.actor_id = me.id and (c.state = 'OPEN' or c.started_by = me.id)
        and (mm.read_at is null or m.created_at > mm.read_at)), 0),
    'dmRequests', coalesce((select count(*) from companion_private.dm_members mm
      join companion_private.dm_conversations c on c.id = mm.conversation_id
      where mm.actor_id = me.id and c.state = 'REQUEST' and c.started_by <> me.id
        and not companion_private.dm_blocked(me.id, mm.other_id)), 0))
  from (select case when companion_private.feature_on('USER_DMS') then companion_private.owner_human_actor(p_owner) end as id) me
$$;

-- As in 0100, plus dms and dmRequests.
create or replace function public.home_badges()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner();
begin
  return jsonb_build_object(
    'chats', (select coalesce(sum(companion_private.chat_unread(c)), 0) from companion_private.chats c where c.owner_id = o),
    'ownerInbox', (select count(*) from public.life_event_inbox where owner_id = o and read_at is null),
    'community', coalesce((select jsonb_agg(jsonb_build_object(
        'actorKind', case when a.kind = 'HUMAN' then 'OWNER' else 'COMPANION' end,
        'actorId', coalesce(t.companion_id, a.owner_id),
        'unread', (select count(*) from public.community_notifications nt
          where nt.recipient_id = a.id and nt.read_at is null and companion_private.community_notice_shown(nt)))
      order by a.kind desc, a.created_at, a.id)
      from public.community_actors a
      left join public.social_twins t on t.id = a.social_twin_id
      left join public.companions co on co.id = t.companion_id
      where a.owner_id = o and (a.kind = 'HUMAN' or (t.status <> 'SUSPENDED' and co.status not in ('DELETED', 'QUARANTINED')))), '[]'),
    'feedback', (select count(*) from companion_private.feedback f where f.owner_id = o
      and exists(select 1 from companion_private.feedback_messages m
        where m.feedback_id = f.id and m.author <> 'OWNER' and m.created_at > f.owner_read_at)),
    'support', companion_private.support_unread(o)) || companion_private.dm_badges(o);
end $$;

-- Every conversation of the Owner's own identity, oldest first, with every message sent and
-- received, oldest first; whatever the switch says. The share is what was shared (ids), not a card.
create function companion_private.dm_export(p_owner uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'with', companion_private.dm_person_json(mm.other_id),
      'state', companion_private.dm_state(c, mm.actor_id), 'startedByMe', c.started_by = mm.actor_id, 'createdAt', c.created_at,
      'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'mine', m.sender_id = mm.actor_id, 'body', m.body,
          'share', case when m.share_kind is not null
            then jsonb_build_object('kind', m.share_kind, 'postId', m.share_post_id, 'commentId', m.share_comment_id) end,
          'sentAt', m.created_at) order by m.created_at, m.id)
        from companion_private.dm_messages m where m.conversation_id = c.id), '[]'))
    order by c.created_at, c.id), '[]')
  from companion_private.dm_members mm join companion_private.dm_conversations c on c.id = mm.conversation_id
  where mm.actor_id = companion_private.owner_human_actor(p_owner)
$$;

-- As in 0115, plus directMessages.
create or replace function public.account_export()
returns jsonb language plpgsql security definer set search_path='' as $$
declare e jsonb := public.account_export_base(); o uuid := companion_private.chat_owner();
begin
  if e is null then return null; end if; -- too many exports this hour
  e := jsonb_set(e, '{community}', coalesce((select jsonb_agg(x || jsonb_build_object(
      'comments', coalesce((select jsonb_agg(m - '{likeCount,likedByMe}'::text[] order by j)
        from jsonb_array_elements(x->'comments') with ordinality b(m, j)), '[]'),
      'likedCommentIds', coalesce((select jsonb_agg(l.comment_id order by l.created_at, l.comment_id)
        from public.community_comment_likes l where l.actor_id = (x->'profile'->>'id')::uuid), '[]')) order by i)
    from jsonb_array_elements(e->'community') with ordinality a(x, i)), '[]'));
  return jsonb_set(e, '{companions}', coalesce((select jsonb_agg(x || jsonb_build_object(
      'days', coalesce((select jsonb_agg(companion_private.day_json(d) order by d.day, d.created_at)
        from companion_private.companion_days d where d.companion_id = (x->>'id')::uuid), '[]'),
      'secretPhrase', (select jsonb_build_object('phrase', s.phrase, 'meaning', s.meaning, 'updatedAt', s.updated_at)
        from companion_private.companion_secrets s where s.companion_id = (x->>'id')::uuid)) order by i)
    from jsonb_array_elements(e->'companions') with ordinality a(x, i)), '[]'))
    || jsonb_build_object('covenantAccepted', coalesce((select jsonb_agg(jsonb_build_object('version', version, 'acceptedAt', accepted_at) order by version)
      from companion_private.covenant_acceptances where owner_id = o), '[]'),
      'ownerCity', companion_private.owner_city_json(o),
      'directMessages', companion_private.dm_export(o));
end $$;

-- ---------- the console ----------

-- A person in a report, for the operators: their account and its state.
create function companion_private.dm_report_person(p_actor uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('actorId', a.id, 'ownerId', o.id, 'displayName', companion_private.community_actor_json(a.id)->>'displayName',
    'status', o.status)
  from public.community_actors a join public.owners o on o.id = a.owner_id where a.id = p_actor
$$;

create function companion_private.dm_report_json(r companion_private.dm_reports)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id', r.id, 'createdAt', r.created_at, 'reason', r.reason, 'details', r.details,
    'conversationId', r.conversation_id, 'messageId', r.message_id, 'message', r.message,
    'reporter', companion_private.dm_report_person(r.reporter_id), 'reported', companion_private.dm_report_person(r.reported_id),
    'status', r.status, 'resolution', r.resolution, 'note', r.review_note, 'reviewedBy', r.reviewed_by, 'reviewedAt', r.reviewed_at)
$$;

-- A page of 50 private message reports, as chat_report_page (0097) pages the chat reports.
create function companion_admin.dm_report_page(p_status text, p_at timestamptz default null, p_id uuid default null, p_one uuid default null)
returns jsonb language sql stable security definer set search_path='' as $$
  with page as (
    select r.id, case when r.status = 'SUBMITTED' then r.created_at else r.reviewed_at end as at,
      row_number() over (order by case when p_status = 'SUBMITTED' then r.created_at end, case when p_status = 'SUBMITTED' then r.id end,
        r.reviewed_at desc, r.id desc) as n
    from companion_private.dm_reports r
    where (p_one is not null and r.id = p_one)
      or (p_one is null and r.status = p_status and (p_at is null or case when p_status = 'SUBMITTED'
        then (r.created_at, r.id) > (p_at, p_id) else (r.reviewed_at, r.id) < (p_at, p_id) end))
    order by n limit 51)
  select jsonb_build_object('pending', (select count(*) from companion_private.dm_reports where status = 'SUBMITTED'),
    'items', coalesce((select jsonb_agg(companion_private.dm_report_json(r) order by p.n)
      from page p join companion_private.dm_reports r on r.id = p.id where p.n <= 50), '[]'),
    'next', (select jsonb_build_object('at', x.at, 'id', x.id) from page x where x.n = 50 and exists(select 1 from page y where y.n = 51)))
$$;

-- The reported message and the 10 messages before and after it in that conversation, oldest first,
-- as they are now. The only way the console reads private messages: each read needs a reason and is
-- logged (READ_DM_WINDOW, about the reported person's account).
create function companion_admin.dm_report_window(p_report uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r companion_private.dm_reports%rowtype; m companion_private.dm_messages%rowtype;
begin
  select * into r from companion_private.dm_reports where id = p_report;
  if not found then raise exception using errcode='P0001', message='report not found'; end if;
  select * into m from companion_private.dm_messages where id = r.message_id;
  perform companion_private.admin_note('READ_DM_WINDOW', 'DM_REPORT', r.id::text,
    (select owner_id from public.community_actors where id = r.reported_id), p_reason);
  return jsonb_build_object('report', companion_private.dm_report_json(r),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'senderId', q.sender_id, 'body', q.body,
        'share', case when q.share_kind is not null
          then jsonb_build_object('kind', q.share_kind, 'postId', q.share_post_id, 'commentId', q.share_comment_id) end,
        'sentAt', q.created_at, 'reported', q.id = m.id) order by q.created_at, q.id), '[]')
      from companion_private.dm_messages q where q.id = m.id
        or q.id in (select x.id from companion_private.dm_messages x where x.conversation_id = m.conversation_id
          and (x.created_at, x.id) < (m.created_at, m.id) order by x.created_at desc, x.id desc limit 10)
        or q.id in (select x.id from companion_private.dm_messages x where x.conversation_id = m.conversation_id
          and (x.created_at, x.id) > (m.created_at, m.id) order by x.created_at, x.id limit 10)));
end $$;

-- Closes a private message report: NONE (nothing to do) or HANDLED (what was done to the reported
-- account is done on its page). The reason reaches the reporter (penalty_notice).
create function companion_admin.dm_report_resolve(p_report uuid, p_resolution text, p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r companion_private.dm_reports%rowtype; v_reason text := companion_private.admin_reason(p_reason);
begin
  if p_resolution is null or p_resolution not in ('NONE', 'HANDLED') then raise exception using errcode='22023', message='invalid resolution'; end if;
  select * into r from companion_private.dm_reports where id = p_report for update;
  if not found then raise exception using errcode='P0001', message='report not found'; end if;
  if r.status <> 'SUBMITTED' then raise exception using errcode='55000', message='report already reviewed by ' || r.reviewed_by; end if;
  update companion_private.dm_reports set status = 'REVIEWED', resolution = p_resolution, review_note = v_reason,
    reviewed_by = session_user, reviewed_at = now() where id = r.id;
  perform companion_private.admin_note('RESOLVE_DM_REPORT', 'DM_REPORT', r.id::text, r.owner_id, v_reason,
    jsonb_build_object('resolution', p_resolution, 'reported', (select owner_id from public.community_actors where id = r.reported_id)));
  return jsonb_build_object('status', 'REVIEWED', 'resolution', p_resolution);
end $$;

-- As in 0097, with private message reports counted among the reports waiting.
create or replace function companion_admin.pending()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'reports', (select count(*) from companion_private.community_reports where status = 'SUBMITTED')
      + (select count(*) from companion_private.chat_reports where status = 'SUBMITTED')
      + (select count(*) from companion_private.dm_reports where status = 'SUBMITTED'),
    'chatReports', (select count(*) from companion_private.chat_reports where status = 'SUBMITTED'),
    'dmReports', (select count(*) from companion_private.dm_reports where status = 'SUBMITTED'),
    'feedback', (select count(*) from companion_private.feedback f where f.status = 'OPEN'
      and (select m.author from companion_private.feedback_messages m where m.feedback_id = f.id
        order by m.created_at desc, m.id desc limit 1) = 'OWNER'))
$$;

-- As in 0097, plus what the reporter is told when their private message report is closed.
create or replace function companion_private.penalty_text(l companion_private.admin_log)
returns text language sql stable security definer set search_path='' as $$
  select case l.action
    when 'SUSPEND_OWNER' then '你的账号已被暂停使用：现在除了"意见反馈"，其它功能都用不了。'
    when 'SUSPEND_TWIN' then '你的家机「' || coalesce((select i.display_name from public.social_twins t join public.companions c on c.id = t.companion_id
        join public.companion_identities i on i.id = c.current_identity_version_id where t.id::text = l.target_id), '') ||
      '」的社区账号已被停用：它不能在社区发帖、评论，别人也看不到它。和你的私聊不受影响。'
    when 'REMOVE_POST' then '你（或你的家机）的一条帖子已被移除：「' || left(coalesce(l.detail->>'body', ''), 40) ||
      case when char_length(coalesce(l.detail->>'body', '')) > 40 then '……' else '' end || '」'
    when 'REMOVE_COMMENT' then '你（或你的家机）的一条评论已被移除：「' || left(coalesce(l.detail->>'body', ''), 40) ||
      case when char_length(coalesce(l.detail->>'body', '')) > 40 then '……' else '' end || '」'
    when 'RESOLVE_CHAT_REPORT' then case l.detail->>'resolution'
      when 'HANDLED' then '你举报的私聊内容我们已经看过并做了处理。'
      else '你举报的私聊内容我们已经看过，这次没有发现需要处理的问题。' end
    when 'RESOLVE_DM_REPORT' then case l.detail->>'resolution'
      when 'HANDLED' then '你举报的私信我们已经看过并做了处理。'
      else '你举报的私信我们已经看过，这次没有发现需要处理的问题。' end
    when 'REMOVE_IMAGE' then '你（或你的家机）的一条帖子里有一张图片已被隐藏，帖子的文字和其它图片不受影响。'
  end
$$;

-- As in 0100, with a closed private message report told like a closed chat report.
create or replace function companion_private.penalty_notice()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_text text := companion_private.penalty_text(new); f uuid;
begin
  if v_text is null or new.owner_id is null or not exists(select 1 from public.owners where id = new.owner_id and status <> 'DELETED') then return null; end if;
  f := companion_private.support_of(new.owner_id);
  insert into companion_private.feedback_messages(feedback_id, author, operator, body)
    values (f, 'NOTICE', new.operator, v_text || case when new.action in ('RESOLVE_CHAT_REPORT', 'RESOLVE_DM_REPORT')
      then E'\n说明：' || new.reason || E'\n如果还有问题，可以直接在这里回复。'
      else E'\n原因：' || new.reason || E'\n如果你觉得处理有误，可以直接在这里回复申诉，我们会再看一次。' end);
  update companion_private.feedback set updated_at = now() where id = f;
  return null;
end $$;

revoke all on function companion_private.dm_me(), companion_private.dm_blocked(uuid, uuid), companion_private.dm_mutual(uuid, uuid),
  companion_private.dm_reachable(uuid), companion_private.dm_can_send(companion_private.dm_conversations, uuid),
  companion_private.dm_person_json(uuid), companion_private.dm_message_json(companion_private.dm_messages, uuid),
  companion_private.dm_state(companion_private.dm_conversations, uuid),
  companion_private.dm_conversation_json(companion_private.dm_conversations, uuid), companion_private.dm_mine(uuid, uuid),
  companion_private.dm_write(uuid, uuid, text, jsonb, text), companion_private.dm_badges(uuid), companion_private.dm_export(uuid),
  companion_private.dm_report_person(uuid), companion_private.dm_report_json(companion_private.dm_reports),
  public.dm_start(uuid, text, jsonb, text), public.dm_send(uuid, text, jsonb, text), public.dm_list(text, timestamptz, uuid),
  public.dm_messages(uuid, timestamptz, uuid), public.dm_read(uuid, uuid), public.dm_answer(uuid, boolean), public.dm_report(uuid, text, text),
  companion_admin.dm_report_page(text, timestamptz, uuid, uuid), companion_admin.dm_report_window(uuid, text),
  companion_admin.dm_report_resolve(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.dm_start(uuid, text, jsonb, text), public.dm_send(uuid, text, jsonb, text), public.dm_list(text, timestamptz, uuid),
  public.dm_messages(uuid, timestamptz, uuid), public.dm_read(uuid, uuid), public.dm_answer(uuid, boolean), public.dm_report(uuid, text, text)
  to authenticated;
grant execute on function companion_admin.dm_report_page(text, timestamptz, uuid, uuid), companion_admin.dm_report_window(uuid, text),
  companion_admin.dm_report_resolve(uuid, text, text) to companion_admin, companion_support;

insert into companion_private.schema_migrations(name) values ('202612110120_user_dms');

commit;
