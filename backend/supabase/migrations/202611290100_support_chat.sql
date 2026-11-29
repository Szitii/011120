begin;

-- 官方对话 (2026-11-29): what was 意见反馈 becomes one conversation per Owner with the team, shown in
-- the App like a chat, plus announcements from the team to everyone.
--
--  * One conversation per Owner (the old feedback row; earlier threads are merged into the oldest).
--    Its messages, oldest first:
--      OWNER         the Owner wrote it (what used to be feedback and appeals);
--      TEAM          a person on the team wrote it (人工客服), an answer or a message of their own;
--      NOTICE        written by the system: what the operators did and why (0095/0097's notices);
--      ANNOUNCEMENT  a 公告 to everyone, read from its own table and placed in each conversation by time,
--                    so publishing one writes one row, whatever the number of Owners.
--  * The conversation is the team's to handle (OPEN) when the Owner wrote; CLOSED when handled.
--    The Owner can always write; that opens it again.
--  * Read state: one point in time per Owner. TEAM, NOTICE and ANNOUNCEMENT messages after it are
--    unread. An Owner who never opened it starts at their sign-up, so earlier announcements still show
--    (while they run) but are not counted as unread.
--  * App:  GET /v0/support?cursor=  a page of messages, newest first, and the unread count;
--          POST /v0/support/messages { body, appVersion?, platform? } (Idempotency-Key);
--          PUT /v0/support/read.
--    The old /v0/feedback routes keep working on the same conversation until the App moves.
--  * Console: a 客服 can write to any Owner first; only a 主管 publishes or withdraws announcements.

-- ---------- one conversation per Owner ----------

-- The first message of a thread the Owner started carries that thread's retry key from now on.
update companion_private.feedback_messages m set key_hash = f.key_hash
from companion_private.feedback f
where m.feedback_id = f.id and f.kind = 'FEEDBACK' and m.key_hash is null and m.author = 'OWNER'
  and m.id = (select x.id from companion_private.feedback_messages x where x.feedback_id = f.id order by x.created_at, x.id limit 1)
  and not exists(select 1 from companion_private.feedback_messages y where y.feedback_id = f.id and y.key_hash = f.key_hash);

-- Every check on the messages goes; they come back below with NOTICE allowed.
do $$ declare c text; begin
  for c in select conname from pg_catalog.pg_constraint
      where conrelid = 'companion_private.feedback_messages'::regclass and contype = 'c' loop
    execute format('alter table companion_private.feedback_messages drop constraint %I', c);
  end loop;
end $$;

-- A notice's first message was the system's, not a person's.
update companion_private.feedback_messages m set author = 'NOTICE'
from companion_private.feedback f
where m.feedback_id = f.id and f.kind = 'NOTICE' and m.author = 'TEAM'
  and m.id = (select x.id from companion_private.feedback_messages x where x.feedback_id = f.id order by x.created_at, x.id limit 1);

alter table companion_private.feedback_messages
  add check (author in ('OWNER', 'TEAM', 'NOTICE')),
  add check (char_length(body) between 1 and 2000 and body ~ '\S'),
  -- The operator behind a TEAM message, or whose action a NOTICE tells about (never shown to the Owner).
  add check ((author = 'OWNER') = (operator is null)),
  add check (author = 'OWNER' or key_hash is null),
  add check (key_hash ~ '^[a-f0-9]{64}$');

-- Each Owner's threads become their oldest one.
create temporary table support_merge on commit drop as
  select f.id, first_value(f.id) over (partition by f.owner_id order by f.created_at, f.id) as keep
  from companion_private.feedback f;
update companion_private.feedback k set
    status = case when exists(select 1 from companion_private.feedback x join support_merge s on s.id = x.id
      where s.keep = k.id and x.status = 'OPEN') then 'OPEN' else 'CLOSED' end,
    updated_at = (select max(x.updated_at) from companion_private.feedback x join support_merge s on s.id = x.id where s.keep = k.id),
    owner_read_at = (select min(x.owner_read_at) from companion_private.feedback x join support_merge s on s.id = x.id where s.keep = k.id),
    app_version = coalesce((select x.app_version from companion_private.feedback x join support_merge s on s.id = x.id
      where s.keep = k.id and x.app_version is not null order by x.created_at desc limit 1), k.app_version),
    platform = coalesce((select x.platform from companion_private.feedback x join support_merge s on s.id = x.id
      where s.keep = k.id and x.platform is not null order by x.created_at desc limit 1), k.platform)
where k.id in (select keep from support_merge);
-- A key used in two of one Owner's threads stays on the earliest message only (it must be unique in the conversation).
update companion_private.feedback_messages set key_hash = null where id in (
  select q.id from (select m.id, row_number() over (partition by s.keep, m.key_hash order by m.created_at, m.id) as n
    from companion_private.feedback_messages m join support_merge s on s.id = m.feedback_id where m.key_hash is not null) q
  where q.n > 1);
update companion_private.feedback_messages m set feedback_id = s.keep
from support_merge s where m.feedback_id = s.id and s.id <> s.keep;
delete from companion_private.feedback f using support_merge s where f.id = s.id and s.id <> s.keep;

alter table companion_private.feedback drop column kind, drop column key_hash, add unique (owner_id);
drop index companion_private.feedback_owner;

-- ---------- announcements ----------

create table companion_private.announcements (
  id uuid primary key default gen_random_uuid(),
  body text not null check (char_length(body) between 1 and 2000 and body ~ '\S'),
  -- The 主管 who published it (never shown to the Owner).
  operator text not null default session_user,
  created_at timestamptz not null default now(),
  -- Shown until then; null: until withdrawn.
  ends_at timestamptz,
  withdrawn_at timestamptz,
  withdrawn_by text,
  check ((withdrawn_at is null) = (withdrawn_by is null))
);
create index announcements_live on companion_private.announcements(created_at desc, id desc) where withdrawn_at is null;
alter table companion_private.announcements enable row level security;
alter table companion_private.announcements force row level security;
revoke all on companion_private.announcements from public, anon, authenticated;

-- What an Owner sees now: neither withdrawn nor over.
create function companion_private.announcement_live(a companion_private.announcements)
returns boolean language sql stable set search_path='' as $$
  select a.withdrawn_at is null and (a.ends_at is null or a.ends_at > now())
$$;

-- ---------- the conversation ----------

-- The Owner's conversation, made when first needed (handled, read up to their sign-up).
create function companion_private.support_of(p_owner uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare f uuid;
begin
  select id into f from companion_private.feedback where owner_id = p_owner;
  if found then return f; end if;
  insert into companion_private.feedback(owner_id, status, owner_read_at)
    select o.id, 'CLOSED', o.created_at from public.owners o where o.id = p_owner
    on conflict (owner_id) do nothing returning id into f;
  if f is null then select id into f from companion_private.feedback where owner_id = p_owner; end if;
  if f is null then raise exception using errcode='P0001', message='owner not found'; end if;
  return f;
end $$;

-- Up to when the Owner has read: their conversation's mark, or their sign-up.
create function companion_private.support_read_at(p_owner uuid)
returns timestamptz language sql stable security definer set search_path='' as $$
  select coalesce((select f.owner_read_at from companion_private.feedback f where f.owner_id = p_owner),
    (select o.created_at from public.owners o where o.id = p_owner))
$$;

-- Messages from the team (people, notices, announcements) the Owner has not read.
create function companion_private.support_unread(p_owner uuid)
returns integer language sql stable security definer set search_path='' as $$
  with r as (select companion_private.support_read_at(p_owner) as at)
  select ((select count(*) from companion_private.feedback_messages m join companion_private.feedback f on f.id = m.feedback_id, r
      where f.owner_id = p_owner and m.author <> 'OWNER' and m.created_at > r.at)
    + (select count(*) from companion_private.announcements a, r
      where companion_private.announcement_live(a) and a.created_at > r.at))::integer
$$;

-- A page of 30 messages, newest first (announcements placed by time), and the unread count.
-- The cursor is the last item's "createdAt|id".
create function public.support_page(p_before_at timestamptz default null, p_before_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare o uuid := companion_private.feedback_owner(); items jsonb; n integer; last_item jsonb;
begin
  if (p_before_at is null) <> (p_before_id is null) then raise exception using errcode='22023', message='invalid cursor'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'kind', q.kind, 'body', q.body, 'createdAt', q.created_at)
      order by q.created_at desc, q.id desc), '[]') into items
  from (select * from (
      select m.id, m.author as kind, m.body, m.created_at from companion_private.feedback_messages m
        join companion_private.feedback f on f.id = m.feedback_id where f.owner_id = o
      union all
      select a.id, 'ANNOUNCEMENT', a.body, a.created_at from companion_private.announcements a where companion_private.announcement_live(a)) x
    where p_before_at is null or (x.created_at, x.id) < (p_before_at, p_before_id)
    order by x.created_at desc, x.id desc limit 31) q;
  n := jsonb_array_length(items);
  if n > 30 then items := items - 30; end if;
  last_item := items->(jsonb_array_length(items) - 1);
  return jsonb_build_object('items', items, 'unread', companion_private.support_unread(o),
    'nextCursor', case when n > 30 then to_char((last_item->>'createdAt')::timestamptz at time zone 'UTC',
      'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') || '|' || (last_item->>'id') end);
end $$;

-- The Owner writes to the team. The same key answers the first send; with other text it is a
-- conflict. Writing means the Owner has read what came before. At most 20 a day (0068).
create function public.support_send(p_body text, p_app_version text, p_platform text, p_key text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.feedback_owner(); v_body text := companion_private.feedback_body(p_body);
  f uuid; m companion_private.feedback_messages%rowtype;
begin
  if p_key is null or p_key !~ '^[a-f0-9]{64}$' or (p_platform is not null and p_platform not in ('IOS', 'ANDROID', 'WEB')) then
    raise exception using errcode='22023', message='invalid feedback';
  end if;
  f := companion_private.support_of(o);
  perform 1 from companion_private.feedback where id = f for update;
  select * into m from companion_private.feedback_messages where feedback_id = f and key_hash = p_key;
  if not found then
    perform companion_private.feedback_room(o);
    insert into companion_private.feedback_messages(feedback_id, author, body, key_hash) values (f, 'OWNER', v_body, p_key) returning * into m;
    update companion_private.feedback set status = 'OPEN', updated_at = now(), owner_read_at = now(),
      app_version = coalesce(nullif(btrim(p_app_version), ''), app_version), platform = coalesce(p_platform, platform) where id = f;
  elsif m.body <> v_body then raise exception using errcode='23505', message='idempotency conflict';
  end if;
  return jsonb_build_object('id', m.id, 'kind', m.author, 'body', m.body, 'createdAt', m.created_at);
end $$;

-- The Owner has read everything shown so far.
create function public.support_read()
returns jsonb language plpgsql security definer set search_path='' as $$
declare f uuid := companion_private.support_of(companion_private.feedback_owner());
begin
  -- Made first, then marked: in one statement the new row would not be seen.
  update companion_private.feedback set owner_read_at = now() where id = f;
  return jsonb_build_object('unread', 0);
end $$;

-- ---------- the old feedback routes, on the same conversation ----------

-- As in 0095, the conversation as one thread: kind is always FEEDBACK, a notice shows as the team's,
-- announcements are not in it.
create or replace function companion_private.feedback_json(p_feedback uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id', f.id, 'kind', 'FEEDBACK', 'status', f.status, 'createdAt', f.created_at, 'updatedAt', f.updated_at,
    'unread', exists(select 1 from companion_private.feedback_messages m
      where m.feedback_id = f.id and m.author <> 'OWNER' and m.created_at > f.owner_read_at),
    'messages', (select jsonb_agg(jsonb_build_object('id', m.id, 'author', case when m.author = 'OWNER' then 'OWNER' else 'TEAM' end,
        'body', m.body, 'createdAt', m.created_at) order by m.created_at, m.id)
      from companion_private.feedback_messages m where m.feedback_id = f.id))
  from companion_private.feedback f where f.id = p_feedback
$$;

-- "A new thread" now writes in the conversation and answers it.
create or replace function public.feedback_send(p_body text, p_app_version text, p_platform text, p_key text)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  perform public.support_send(p_body, p_app_version, p_platform, p_key);
  return companion_private.feedback_json(companion_private.support_of(companion_private.feedback_owner()));
end $$;

create or replace function public.feedback_add(p_feedback uuid, p_body text, p_key text)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not exists(select 1 from companion_private.feedback where id = p_feedback and owner_id = companion_private.feedback_owner()) then
    raise exception using errcode='P0001', message='feedback not found';
  end if;
  perform public.support_send(p_body, null, null, p_key);
  return companion_private.feedback_json(p_feedback);
end $$;

-- As in 0068, with `support`: what GET /v0/support counts as unread. `feedback` stays (0 or 1) for the old screen.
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
    'support', companion_private.support_unread(o));
end $$;

-- As in 0097, but the notice is a NOTICE message in the Owner's conversation. It does not need
-- handling, so the conversation's status stays.
create or replace function companion_private.penalty_notice()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_text text := companion_private.penalty_text(new); f uuid;
begin
  if v_text is null or new.owner_id is null or not exists(select 1 from public.owners where id = new.owner_id and status <> 'DELETED') then return null; end if;
  f := companion_private.support_of(new.owner_id);
  insert into companion_private.feedback_messages(feedback_id, author, operator, body)
    values (f, 'NOTICE', new.operator, v_text || case when new.action = 'RESOLVE_CHAT_REPORT'
      then E'\n说明：' || new.reason || E'\n如果还有问题，可以直接在这里回复。'
      else E'\n原因：' || new.reason || E'\n如果你觉得处理有误，可以直接在这里回复申诉，我们会再看一次。' end);
  update companion_private.feedback set updated_at = now() where id = f;
  return null;
end $$;

-- ---------- the console ----------

-- As in 0095, one conversation per Owner, without kind, and only its latest 100 messages.
create or replace function companion_admin.feedback_page(p_status text, p_waiting boolean default false, p_at timestamptz default null,
  p_id uuid default null, p_one uuid default null)
returns jsonb language sql stable security definer set search_path='' as $$
  with w as (
    select f.id, f.updated_at, (select m.author from companion_private.feedback_messages m where m.feedback_id = f.id
      order by m.created_at desc, m.id desc limit 1) = 'OWNER' as waiting
    from companion_private.feedback f
    where (p_one is not null and f.id = p_one)
      or (p_one is null and f.status = p_status and (p_at is null or (f.updated_at, f.id) < (p_at, p_id)))),
  page as (
    select w.id, w.updated_at as at, w.waiting, row_number() over (order by w.updated_at desc, w.id desc) as n
    from w where p_one is not null or not coalesce(p_waiting, false) or w.waiting
    order by n limit 51),
  t as (select f.*, p.waiting, p.n from page p join companion_private.feedback f on f.id = p.id where p.n <= 50)
  select jsonb_build_object(
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'status', t.status, 'waiting', t.waiting, 'appVersion', t.app_version, 'platform', t.platform,
          'createdAt', t.created_at, 'updatedAt', t.updated_at,
          'owner', (select jsonb_build_object('id', o.id, 'email', u.email, 'displayName', o.display_name, 'status', o.status)
            from public.owners o join auth.users u on u.id = o.auth_user_id where o.id = t.owner_id),
          'more', (select count(*) > 100 from companion_private.feedback_messages m where m.feedback_id = t.id),
          'messages', (select jsonb_agg(jsonb_build_object('id', q.id, 'author', q.author, 'operator', q.operator, 'body', q.body,
              'createdAt', q.created_at) order by q.created_at, q.id)
            from (select m.* from companion_private.feedback_messages m where m.feedback_id = t.id
              order by m.created_at desc, m.id desc limit 100) q)) order by t.n) from t), '[]'),
    'next', (select jsonb_build_object('at', x.at, 'id', x.id) from page x where x.n = 50 and exists(select 1 from page y where y.n = 51)))
$$;

-- An operator writes to an Owner first (the conversation's status stays). Logged with the text.
-- Answers the conversation's id, to open it in the console.
create function companion_admin.support_message(p_owner uuid, p_body text, p_reason text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_body text := companion_private.feedback_body(p_body); f uuid;
begin
  if not exists(select 1 from public.owners where id = p_owner and status <> 'DELETED') then
    raise exception using errcode='P0001', message='owner not found';
  end if;
  f := companion_private.support_of(p_owner);
  perform 1 from companion_private.feedback where id = f for update;
  insert into companion_private.feedback_messages(feedback_id, author, operator, body) values (f, 'TEAM', session_user, v_body);
  update companion_private.feedback set updated_at = now() where id = f;
  perform companion_private.admin_note('SUPPORT_MESSAGE', 'FEEDBACK', f::text, p_owner, p_reason, jsonb_build_object('body', v_body));
  return f;
end $$;

-- The latest 50 announcements, running or not.
create function companion_admin.announcements()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('items', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'body', a.body, 'operator', a.operator,
      'createdAt', a.created_at, 'endsAt', a.ends_at, 'withdrawnAt', a.withdrawn_at, 'withdrawnBy', a.withdrawn_by,
      'live', companion_private.announcement_live(a)) order by a.created_at desc, a.id desc)
    from (select * from companion_private.announcements order by created_at desc, id desc limit 50) a), '[]'))
$$;

-- A 主管 publishes an announcement to everyone, shown until p_ends_at (null: until withdrawn). Logged.
create function companion_admin.announcement_publish(p_body text, p_ends_at timestamptz, p_reason text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_body text := companion_private.feedback_body(p_body); a uuid;
begin
  if not companion_private.admin_supervisor() then raise exception using errcode='42501', message='only a supervisor publishes'; end if;
  if p_ends_at is not null and p_ends_at <= now() then raise exception using errcode='22023', message='announcement already over'; end if;
  insert into companion_private.announcements(body, ends_at) values (v_body, p_ends_at) returning id into a;
  perform companion_private.admin_note('ANNOUNCE', 'ANNOUNCEMENT', a::text, null, p_reason,
    jsonb_build_object('body', v_body, 'endsAt', p_ends_at));
  return a;
end $$;

-- A 主管 takes an announcement back: no one sees it any more. Logged.
create function companion_admin.announcement_withdraw(p_announcement uuid, p_reason text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not companion_private.admin_supervisor() then raise exception using errcode='42501', message='only a supervisor withdraws'; end if;
  update companion_private.announcements set withdrawn_at = now(), withdrawn_by = session_user
    where id = p_announcement and withdrawn_at is null;
  if not found then raise exception using errcode='P0001', message='announcement not found'; end if;
  perform companion_private.admin_note('ANNOUNCE_WITHDRAW', 'ANNOUNCEMENT', p_announcement::text, null, p_reason);
end $$;

revoke all on function companion_private.announcement_live(companion_private.announcements), companion_private.support_of(uuid),
  companion_private.support_read_at(uuid), companion_private.support_unread(uuid),
  public.support_page(timestamptz, uuid), public.support_send(text, text, text, text), public.support_read(),
  companion_admin.support_message(uuid, text, text), companion_admin.announcements(),
  companion_admin.announcement_publish(text, timestamptz, text), companion_admin.announcement_withdraw(uuid, text)
  from public, anon, authenticated;
grant execute on function public.support_page(timestamptz, uuid), public.support_send(text, text, text, text), public.support_read()
  to authenticated;
grant execute on function companion_admin.support_message(uuid, text, text), companion_admin.announcements(),
  companion_admin.announcement_publish(text, timestamptz, text), companion_admin.announcement_withdraw(uuid, text) to companion_admin;
-- A 客服 writes to Owners and sees the announcements; publishing is refused inside for anyone but a 主管.
grant execute on function companion_admin.support_message(uuid, text, text), companion_admin.announcements() to companion_support;

insert into companion_private.schema_migrations(name) values ('202611290100_support_chat');

commit;
