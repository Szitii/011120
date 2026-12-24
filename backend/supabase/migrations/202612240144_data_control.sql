begin;

-- Who sees and deletes what stays behind when a Companion is deleted or an account is closed (the
-- founders, 2026-12-24). Nothing of it goes by itself: somebody in charge looks, gives a reason and
-- decides, for one Companion or one account at a time, and the log keeps who and why.
--
--   最高控制人 (controller)   a member of companion_controller. Sees, deletes, and lets others in. Only who
--                           runs the database makes one (backend/scripts/data-controller.sh); no function
--                           here does, so nobody at the console can take or give that place.
--   data_access             an operator the controller let in: 'VIEW' to look, 'CLEAR' to delete too.
--
-- Every other 主管 and 客服 is refused, here in the database and not only by the console: the personas of
-- deleted Companions; and of closed accounts the name, the address, the chats, the posts and comments, the
-- shared skills, the conversation with the team, the crisis notes, and the words the operators' log keeps.
-- (On the pages about money such an account is a number.) What was reported
-- stays with the reports: whoever handles one has to read it.

do $$ begin create role companion_controller nologin; exception when duplicate_object then null; end $$;

create table companion_private.data_access (
  login text primary key,
  -- The login as the database knows it. Both have to be the same: one renamed, made again under the same name, or
  -- brought back from a backup into another database is not let in until the controller says so again.
  role_oid oid not null,
  level text not null check (level in ('VIEW', 'CLEAR')),
  granted_by text not null default session_user,
  granted_at timestamptz not null default now()
);
alter table companion_private.data_access enable row level security;
alter table companion_private.data_access force row level security;
revoke all on companion_private.data_access from public, anon, authenticated;

create function companion_private.data_controller()
returns boolean language sql stable set search_path='' as $$
  select pg_catalog.pg_has_role(session_user, 'companion_controller', 'MEMBER')
$$;

-- 'CLEAR', 'VIEW' or 'NONE': what the operator calling may do with what stays behind.
create function companion_private.data_level()
returns text language sql stable security definer set search_path='' as $$
  select case when companion_private.data_controller() then 'CLEAR' else coalesce((select d.level from companion_private.data_access d
    join pg_catalog.pg_roles r on r.oid = d.role_oid and r.rolname = d.login where r.rolname = session_user), 'NONE') end
$$;

create function companion_private.data_need(p_level text)
returns void language plpgsql stable set search_path='' as $$
declare v text := companion_private.data_level();
begin
  if v = 'NONE' then raise exception using errcode='42501', message='data access not granted'; end if;
  if p_level = 'CLEAR' and v <> 'CLEAR' then raise exception using errcode='42501', message='data access is for looking only'; end if;
end $$;

-- Whether this Owner's account is closed and the operator calling was not let in.
create function companion_private.data_hidden(p_owner uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select companion_private.data_level() = 'NONE' and exists(select 1 from public.owners o where o.id = p_owner and o.status = 'DELETED')
$$;

-- ---------- what the console showed of closed accounts until now ----------

-- As in 0096, plus who is in control of the data, what the caller may do with it, and how many closed
-- accounts are past the days to be reminded of (null for one who was not let in).
create or replace function companion_admin.whoami()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('login', session_user::text, 'supervisor', companion_private.admin_supervisor(),
    'controller', companion_private.data_controller(), 'data', companion_private.data_level(),
    'dataDue', case when companion_private.data_level() <> 'NONE' then (select count(*) from public.owners o, companion_private.closed_account_policy p
      where o.status = 'DELETED' and coalesce(o.closed_at, o.updated_at) + make_interval(days => p.keep_days) <= now()
        and not exists(select 1 from companion_private.account_purges a where a.owner_id = o.id)) end,
    'limits', jsonb_build_object('creditsPerAction', l.credits_per_action, 'creditsPerDay', l.credits_per_day,
      'chatAccessHours', l.chat_access_hours, 'updatedAt', l.updated_at),
    'creditsToday', coalesce((select sum(abs((x.detail->>'credits')::bigint)) from companion_private.admin_log x
      where x.action = 'WALLET_ADJUST' and x.operator = session_user
        and x.created_at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC'), 0))
  from companion_private.support_limits l
$$;

-- As in 0042, without closed accounts for one who was not let in.
create or replace function companion_admin.owners(p_search text default null)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('items', coalesce(jsonb_agg(q.item order by q.n) filter (where q.n <= 100), '[]'),
    'more', count(*) > 100)
  from (
    select row_number() over (order by o.created_at desc, o.id desc) as n,
      jsonb_build_object('id', o.id, 'email', u.email, 'displayName', o.display_name, 'status', o.status, 'createdAt', o.created_at,
        'companions', (select count(*) from public.companions c where c.owner_id = o.id and c.status <> 'DELETED'),
        'posts', (select count(*) from public.community_posts p join public.community_actors a on a.id = p.actor_id
          where a.owner_id = o.id and p.deleted_at is null)) as item
    from public.owners o join auth.users u on u.id = o.auth_user_id
    where (o.status <> 'DELETED' or (select companion_private.data_level()) <> 'NONE') and (coalesce(btrim(p_search), '') = ''
      or strpos(lower(coalesce(u.email, '')), lower(btrim(p_search))) > 0
      or strpos(lower(coalesce(o.display_name, '')), lower(btrim(p_search))) > 0
      or o.id::text = lower(btrim(p_search)))
    order by 1 limit 101) q
$$;

-- As in 0143. Of a closed account, one who was not let in sees that there was one (`hidden`), and of an open
-- account no deleted Companion.
create or replace function companion_admin.owner_detail(p_owner uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select case when companion_private.data_hidden(o.id) then jsonb_build_object('hidden', true,
    'owner', jsonb_build_object('id', o.id, 'email', null, 'displayName', null, 'status', o.status, 'createdAt', o.created_at,
      'birthDate', null, 'minor', false), 'companions', '[]'::jsonb, 'posts', '[]'::jsonb, 'comments', '[]'::jsonb)
  else jsonb_build_object('hidden', false,
    'owner', jsonb_build_object('id', o.id, 'email', u.email, 'displayName', o.display_name, 'status', o.status,
      'createdAt', o.created_at) || companion_private.owner_birth_date_json(o.id),
    'companions', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'status', c.status, 'displayName', i.display_name,
        'twinId', t.id, 'twinStatus', t.status, 'actorId', a.id) order by c.created_at, c.id)
      from public.companions c left join public.companion_identities i on i.id = c.current_identity_version_id
        left join public.social_twins t on t.companion_id = c.id
        left join public.community_actors a on a.social_twin_id = t.id
      where c.owner_id = o.id and (c.status <> 'DELETED' or (select companion_private.data_level()) <> 'NONE')), '[]'),
    'posts', coalesce((select jsonb_agg(x.item order by x.created_at desc, x.id desc) from (
      select p.created_at, p.id, jsonb_build_object('id', p.id, 'author', companion_private.community_actor_json(p.actor_id) - '{bio,avatar}'::text[],
        'body', case when p.deleted_at is null and p.visibility = 'PRIVATE' then '（仅作者自己可见，不显示正文）' else p.body end,
        'source', p.source, 'createdAt', p.created_at, 'deletedAt', p.deleted_at,
        'removedByAdmin', p.deleted_at is not null and p.body = companion_private.admin_removed_text()) as item
      from public.community_posts p join public.community_actors a on a.id = p.actor_id where a.owner_id = o.id
      order by p.created_at desc, p.id desc limit 30) x), '[]'),
    'comments', coalesce((select jsonb_agg(x.item order by x.created_at desc, x.id desc) from (
      select c.created_at, c.id, jsonb_build_object('id', c.id, 'postId', c.post_id,
        'author', companion_private.community_actor_json(c.actor_id) - '{bio,avatar}'::text[],
        'body', case when c.deleted_at is null and exists(select 1 from public.community_posts p where p.id = c.post_id and p.visibility = 'PRIVATE')
          then '（在一条仅作者自己可见的帖子下，不显示正文）' else c.body end,
        'source', c.source, 'createdAt', c.created_at, 'deletedAt', c.deleted_at,
        'removedByAdmin', c.deleted_at is not null and c.body = companion_private.admin_removed_text()) as item
      from public.community_comments c join public.community_actors a on a.id = c.actor_id where a.owner_id = o.id
      order by c.created_at desc, c.id desc limit 30) x), '[]')) end
  from public.owners o join auth.users u on u.id = o.auth_user_id where o.id = p_owner
$$;

-- As in 0042, without the profile text and the picture: no page shows them, and they may be a closed account's or a
-- deleted Companion's. A reported account has its own in the report's evidence.
create or replace function companion_private.admin_actor_json(p_actor uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select (companion_private.community_actor_json(a.id) - '{bio,avatar}'::text[]) || jsonb_build_object('ownerId', a.owner_id, 'ownerStatus', o.status,
    'twinId', t.id, 'twinStatus', t.status, 'companionId', t.companion_id)
  from public.community_actors a join public.owners o on o.id = a.owner_id
  left join public.social_twins t on t.id = a.social_twin_id
  where a.id = p_actor
$$;

-- As in 0042.
create or replace function companion_admin.chats(p_owner uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('items', coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title,
      'direct', c.direct_companion_id is not null, 'members', companion_private.chat_members_json(c.id),
      'createdAt', c.created_at, 'activeAt', c.active_at,
      'messages', (select count(*) from companion_private.chat_messages m where m.chat_id = c.id and m.status = 'SENT'))
    order by c.active_at desc, c.id desc), '[]'))
  from companion_private.chats c where c.owner_id = p_owner and not companion_private.data_hidden(p_owner)
$$;

-- As in 0096.
create or replace function companion_admin.chat_read(p_chat uuid, p_reason text, p_before_at timestamptz default null,
  p_before_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c companion_private.chats%rowtype; items jsonb; n integer; last_item jsonb;
begin
  if (p_before_at is null) <> (p_before_id is null) then raise exception using errcode='22023', message='invalid cursor'; end if;
  select * into c from companion_private.chats where id = p_chat;
  if not found then raise exception using errcode='P0001', message='chat not found'; end if;
  if companion_private.data_hidden(c.owner_id) then raise exception using errcode='42501', message='data access not granted'; end if;
  -- 客服 read only a chat a 主管 let them read, until it runs out.
  if not companion_private.admin_supervisor() and not exists(select 1 from companion_private.chat_access_requests r
      where r.chat_id = c.id and r.requested_by = session_user and r.status = 'APPROVED' and r.expires_at > now()) then
    raise exception using errcode='42501', message='chat access not approved';
  end if;
  perform companion_private.admin_note('READ_CHAT', 'CHAT', c.id::text, c.owner_id, p_reason,
    jsonb_build_object('before', p_before_at));
  select coalesce(jsonb_agg(q.item order by q.created_at desc, q.id desc), '[]') into items from (
    select m.created_at, m.id, jsonb_build_object('id', m.id, 'companionId', m.companion_id, 'body', m.body, 'action', m.action,
      'status', m.status, 'failure', m.failure, 'createdAt', m.created_at) as item
    from companion_private.chat_messages m
    where m.chat_id = c.id and (p_before_at is null or (m.created_at, m.id) < (p_before_at, p_before_id))
    order by m.created_at desc, m.id desc limit 51) q;
  n := jsonb_array_length(items);
  if n > 50 then items := items - 50; end if;
  last_item := items->(jsonb_array_length(items) - 1);
  return jsonb_build_object(
    'chat', jsonb_build_object('id', c.id, 'ownerId', c.owner_id, 'title', c.title, 'direct', c.direct_companion_id is not null,
      'members', companion_private.chat_members_json(c.id)),
    'items', items,
    'next', case when n > 50 then jsonb_build_object('at', last_item->'createdAt', 'id', last_item->'id') end);
end $$;

-- As in 0096.
create or replace function companion_admin.chat_access_request(p_chat uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c companion_private.chats%rowtype; r companion_private.chat_access_requests%rowtype; v_reason text := companion_private.admin_reason(p_reason);
begin
  select * into c from companion_private.chats where id = p_chat;
  if not found then raise exception using errcode='P0001', message='chat not found'; end if;
  if companion_private.data_hidden(c.owner_id) then raise exception using errcode='42501', message='data access not granted'; end if;
  perform pg_advisory_xact_lock(hashtextextended('chat-access:' || session_user || ':' || p_chat::text, 0));
  select * into r from companion_private.chat_access_requests where chat_id = p_chat and requested_by = session_user
    and (status = 'PENDING' or (status = 'APPROVED' and expires_at > now())) order by created_at desc limit 1;
  if found then return companion_private.chat_access_json(r); end if;
  insert into companion_private.chat_access_requests(chat_id, owner_id, reason) values (c.id, c.owner_id, v_reason) returning * into r;
  perform companion_private.admin_note('REQUEST_CHAT_ACCESS', 'CHAT', c.id::text, c.owner_id, v_reason, jsonb_build_object('request', r.id));
  return companion_private.chat_access_json(r);
end $$;

-- As in 0096.
create or replace function companion_admin.chat_access_list()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('items', coalesce((select jsonb_agg(companion_private.chat_access_json(q) order by q.status <> 'PENDING', q.created_at desc)
    from (
      select r.* from companion_private.chat_access_requests r where companion_private.admin_supervisor() and r.status = 'PENDING'
        and not companion_private.data_hidden(r.owner_id)
      union all
      (select r.* from companion_private.chat_access_requests r
        where case when companion_private.admin_supervisor() then r.status <> 'PENDING' else r.requested_by = session_user end
          and not companion_private.data_hidden(r.owner_id)
        order by r.created_at desc limit 50)) q), '[]'))
$$;

-- As in 0124.
create or replace function companion_admin.crisis_page(p_before_at timestamptz default null, p_before_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare items jsonb; n integer;
begin
  if (p_before_at is null) <> (p_before_id is null) then raise exception using errcode='22023', message='invalid cursor'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'createdAt', q.created_at, 'level', q.level, 'category', q.category,
      'notified', q.notified, 'chatId', q.chat_id, 'messageId', q.message_id,
      'owner', jsonb_build_object('id', q.owner_id, 'displayName', ow.display_name, 'status', ow.status),
      'companion', case when q.companion_id is null then null else jsonb_build_object('id', q.companion_id, 'displayName',
        (select i.display_name from public.companions cc join public.companion_identities i on i.id = cc.current_identity_version_id
          where cc.id = q.companion_id)) end,
      'members', case when q.chat_id is null then '[]'::jsonb else companion_private.chat_members_json(q.chat_id) end,
      'before', (select count(*) from companion_private.crisis_events y where y.owner_id = q.owner_id and (y.created_at, y.id) < (q.created_at, q.id)))
    order by q.created_at desc, q.id desc), '[]') into items
  from (select * from companion_private.crisis_events x
    where (p_before_at is null or (x.created_at, x.id) < (p_before_at, p_before_id))
      and ((select companion_private.data_level()) <> 'NONE' or not exists(select 1 from public.owners z where z.id = x.owner_id and z.status = 'DELETED'))
    order by x.created_at desc, x.id desc limit 51) q
  left join public.owners ow on ow.id = q.owner_id;
  n := jsonb_array_length(items);
  if n > 50 then items := items - 50; end if;
  return jsonb_build_object('items', items, 'next', case when n > 50 then jsonb_build_object(
    'at', items->49->>'createdAt', 'id', items->49->>'id') end);
end $$;

-- As in 0068.
create or replace function companion_admin.feedback(p_status text default 'OPEN')
returns jsonb language sql stable security definer set search_path='' as $$
  with t as (
    select f.*, (select m.author from companion_private.feedback_messages m where m.feedback_id = f.id
      order by m.created_at desc, m.id desc limit 1) = 'OWNER' as waiting
    from companion_private.feedback f
    where ((select companion_private.data_level()) <> 'NONE' or not exists(select 1 from public.owners z where z.id = f.owner_id and z.status = 'DELETED')))
  select jsonb_build_object(
    'waiting', (select count(*) from t where t.status = 'OPEN' and t.waiting),
    'items', coalesce((select jsonb_agg(q.item order by q.n) from (
      select row_number() over (order by t.waiting desc, case when t.waiting then t.updated_at end, t.updated_at desc, t.id) as n,
        jsonb_build_object('id', t.id, 'status', t.status, 'waiting', t.waiting, 'appVersion', t.app_version, 'platform', t.platform,
          'createdAt', t.created_at, 'updatedAt', t.updated_at,
          'owner', (select jsonb_build_object('id', o.id, 'email', u.email, 'displayName', o.display_name, 'status', o.status)
            from public.owners o join auth.users u on u.id = o.auth_user_id where o.id = t.owner_id),
          'messages', (select jsonb_agg(jsonb_build_object('id', m.id, 'author', m.author, 'operator', m.operator, 'body', m.body,
              'createdAt', m.created_at) order by m.created_at, m.id)
            from companion_private.feedback_messages m where m.feedback_id = t.id)) as item
      from t where t.status = p_status order by 1 limit 100) q), '[]'))
$$;

-- As in 0129.
create or replace function companion_admin.feedback_page(p_status text, p_waiting boolean DEFAULT false, p_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_id uuid DEFAULT NULL::uuid, p_one uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with w as (
    select f.id, f.updated_at, (select m.author from companion_private.feedback_messages m where m.feedback_id = f.id
      order by m.created_at desc, m.id desc limit 1) = 'OWNER' as waiting
    from companion_private.feedback f
    where ((select companion_private.data_level()) <> 'NONE' or not exists(select 1 from public.owners z where z.id = f.owner_id and z.status = 'DELETED')) and ((p_one is not null and f.id = p_one)
      or (p_one is null and f.status = p_status and (p_at is null or (f.updated_at, f.id) < (p_at, p_id))
        -- A thread nobody wrote in (an Owner who only marked the official chat as read has one) is no work for anyone.
        and exists(select 1 from companion_private.feedback_messages m where m.feedback_id = f.id)))),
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
          'messages', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'author', q.author, 'operator', q.operator, 'body', q.body,
              'createdAt', q.created_at) order by q.created_at, q.id)
            from (select m.* from companion_private.feedback_messages m where m.feedback_id = t.id
              order by m.created_at desc, m.id desc limit 100) q), '[]')) order by t.n) from t), '[]'),
    'next', (select jsonb_build_object('at', x.at, 'id', x.id) from page x where x.n = 50 and exists(select 1 from page y where y.n = 51)))
$function$;

-- As in 0120: what waits is what the caller can open.
create or replace function companion_admin.pending()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'reports', (select count(*) from companion_private.community_reports where status = 'SUBMITTED')
      + (select count(*) from companion_private.chat_reports where status = 'SUBMITTED')
      + (select count(*) from companion_private.dm_reports where status = 'SUBMITTED'),
    'chatReports', (select count(*) from companion_private.chat_reports where status = 'SUBMITTED'),
    'dmReports', (select count(*) from companion_private.dm_reports where status = 'SUBMITTED'),
    'feedback', (select count(*) from companion_private.feedback f where f.status = 'OPEN'
      and ((select companion_private.data_level()) <> 'NONE' or not exists(select 1 from public.owners z where z.id = f.owner_id and z.status = 'DELETED'))
      and (select m.author from companion_private.feedback_messages m where m.feedback_id = f.id
        order by m.created_at desc, m.id desc limit 1) = 'OWNER'))
$$;

-- As in 0120. The reported message itself is in the report; what stands around it is not for one who was not let in.
create or replace function companion_admin.dm_report_window(p_report uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r companion_private.dm_reports%rowtype; m companion_private.dm_messages%rowtype;
begin
  select * into r from companion_private.dm_reports where id = p_report;
  if not found then raise exception using errcode='P0001', message='report not found'; end if;
  if exists(select 1 from public.community_actors a where a.id in (r.reported_id, r.reporter_id) and companion_private.data_hidden(a.owner_id)) then
    raise exception using errcode='42501', message='data access not granted';
  end if;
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

-- As in 0042, without the words the log keeps of a closed account.
create or replace function companion_admin.log(p_before bigint default null, p_owner uuid default null)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('items', coalesce(jsonb_agg(q.item order by q.id desc) filter (where q.n <= 50), '[]'),
    'next', min(q.id) filter (where q.n = 50 and q.total > 50))
  from (
    select l.id, row_number() over (order by l.id desc) as n, count(*) over () as total,
      jsonb_build_object('id', l.id, 'operator', l.operator, 'action', l.action, 'targetType', l.target_type,
        'targetId', l.target_id, 'ownerId', l.owner_id, 'reason', l.reason,
        'detail', case when companion_private.data_hidden(l.owner_id) then l.detail - '{body,title,summary,from,to}'::text[] else l.detail end, 'createdAt', l.created_at) as item
    from companion_private.admin_log l
    where (p_before is null or l.id < p_before) and (p_owner is null or l.owner_id = p_owner)
    order by l.id desc limit 51) q
$$;

-- As in 0136.
create or replace function companion_admin.picture_page(p_removed boolean default false, p_at timestamptz default null, p_name text default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare items jsonb; n integer;
begin
  if (p_at is null) <> (p_name is null) then raise exception using errcode='22023', message='invalid cursor'; end if;
  if p_removed then
    select coalesce(jsonb_agg(jsonb_build_object('name', r.object_name, 'postId', r.post_id, 'at', r.reviewed_at, 'removedBy', r.reviewed_by,
        'gone', exists(select 1 from public.companions c where c.id = r.companion_id and c.status = 'DELETED'),
        'owner', jsonb_build_object('id', o.id, 'displayName', o.display_name)) order by r.reviewed_at desc, r.object_name), '[]') into items
      from (select * from companion_private.picture_reviews w where w.outcome = 'REMOVED' and not companion_private.data_hidden(w.owner_id)
          and ((select companion_private.data_level()) <> 'NONE' or not exists(select 1 from public.companions c where c.id = w.companion_id and c.status = 'DELETED'))
          -- Of a deleted Companion's only what is still there to be dealt with.
          and (w.post_id is not null or not exists(select 1 from public.companions c where c.id = w.companion_id and c.status = 'DELETED')
            or w.object_name in (select companion_private.companion_faces(w.companion_id)))
        and (w.post_id is null or exists(select 1 from companion_private.post_media m where m.object_name = w.object_name and m.review_status = 'REMOVED'))
        order by w.reviewed_at desc, w.object_name limit 48) r
      join public.owners o on o.id = r.owner_id;
    return jsonb_build_object('items', items, 'next', null);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('name', q.object_name, 'postId', q.post_id, 'at', q.created_at,
      'body', (select p.body from public.community_posts p where p.id = q.post_id),
      'author', companion_private.admin_actor_json(q.actor_id)) order by q.created_at desc, q.object_name desc), '[]') into items
    from (select * from companion_private.pictures_waiting w where p_at is null or (w.created_at, w.object_name) < (p_at, p_name)
      order by w.created_at desc, w.object_name desc limit 25) q;
  n := jsonb_array_length(items);
  if n > 24 then items := items - 24; end if;
  return jsonb_build_object('items', items, 'next', case when n > 24 then jsonb_build_object('at', items->23->>'at', 'name', items->23->>'name') end);
end $$;

-- As in 0096.
create or replace function companion_admin.chat_access_decide(p_request uuid, p_approve boolean, p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r companion_private.chat_access_requests%rowtype; v_reason text := companion_private.admin_reason(p_reason);
begin
  if not companion_private.admin_supervisor() then raise exception using errcode='42501', message='only a supervisor decides'; end if;
  if p_approve is null then raise exception using errcode='22023', message='approve must be true or false'; end if;
  select * into r from companion_private.chat_access_requests where id = p_request for update;
  if not found then raise exception using errcode='P0001', message='request not found'; end if;
  if companion_private.data_hidden(r.owner_id) then raise exception using errcode='42501', message='data access not granted'; end if;
  if r.status <> 'PENDING' then raise exception using errcode='55000', message='request already decided'; end if;
  update companion_private.chat_access_requests set status = case when p_approve then 'APPROVED' else 'REJECTED' end,
      decided_by = session_user, decision_note = v_reason, decided_at = now(),
      expires_at = case when p_approve then now() + make_interval(hours => (select chat_access_hours from companion_private.support_limits)) end
    where id = r.id returning * into r;
  perform companion_private.admin_note(case when p_approve then 'APPROVE_CHAT_ACCESS' else 'REJECT_CHAT_ACCESS' end, 'CHAT', r.chat_id::text,
    r.owner_id, v_reason, jsonb_build_object('request', r.id, 'requestedBy', r.requested_by));
  return companion_private.chat_access_json(r);
end $$;

-- As in 0042: the sums stay whole, a closed account has no name in them. 0058 reads this one too.
create or replace function companion_admin.spend(p_from date, p_to date)
returns jsonb language sql stable security definer set search_path='' as $$
  with entries as (
    select (u.created_at at time zone 'UTC')::date as day, t.provider_id, t.provider_model, t.companion_id, t.owner_id, t.currency,
      1 as calls, (u.status <> 'SUCCEEDED')::int as failed, u.input_tokens, u.output_tokens,
      u.actual_cost_minor + coalesce((select sum(x.cost_delta_minor) from public.compute_ledger_entries x
        where x.transaction_id = t.id and x.entry_type = 'RECONCILIATION' and x.id <> u.id), 0) as cost
    from public.compute_transactions t
    join lateral (select e.* from public.compute_ledger_entries e
      where e.transaction_id = t.id and e.entry_type in ('SETTLEMENT', 'RECONCILIATION')
      order by e.sequence desc limit 1) u on true
    where u.created_at >= p_from::timestamp at time zone 'UTC'
      and u.created_at < (p_to + 1)::timestamp at time zone 'UTC')
  select jsonb_build_object(
    'from', p_from, 'to', p_to,
    'totals', coalesce((select jsonb_agg(jsonb_build_object('currency', x.currency, 'calls', x.calls, 'costMinor', x.cost)
        order by x.currency)
      from (select currency, sum(calls) as calls, sum(cost) as cost from entries group by currency) x), '[]'),
    'byDay', coalesce((select jsonb_agg(jsonb_build_object('day', x.day, 'provider', x.provider_id, 'model', x.provider_model,
        'currency', x.currency, 'calls', x.calls, 'failed', x.failed, 'inputTokens', x.input_tokens,
        'outputTokens', x.output_tokens, 'costMinor', x.cost) order by x.day desc, x.cost desc, x.provider_id, x.provider_model)
      from (select day, provider_id, provider_model, currency, sum(calls) as calls, sum(failed) as failed,
          sum(input_tokens) as input_tokens, sum(output_tokens) as output_tokens, sum(cost) as cost
        from entries group by day, provider_id, provider_model, currency) x), '[]'),
    'byCompanion', coalesce((select jsonb_agg(jsonb_build_object('companionId', x.companion_id, 'ownerId', x.owner_id,
        'displayName', (select i.display_name from public.companions c
          join public.companion_identities i on i.id = c.current_identity_version_id where c.id = x.companion_id
            and not companion_private.data_hidden(x.owner_id)),
        'currency', x.currency, 'calls', x.calls, 'costMinor', x.cost) order by x.cost desc, x.companion_id)
      from (select companion_id, owner_id, currency, sum(calls) as calls, sum(cost) as cost
        from entries group by companion_id, owner_id, currency order by sum(cost) desc, companion_id limit 20) x), '[]'))
$$;

-- As in 0094.
create or replace function companion_admin.cost_checks(p_month date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_from date := date_trunc('month', p_month)::date;
  v_to date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  t0 timestamptz := v_from::timestamp at time zone 'UTC';
  t1 timestamptz := (v_to + 1)::timestamp at time zone 'UTC';
  p companion_private.voice_prices%rowtype;
begin
  select * into p from companion_private.voice_prices;
  return jsonb_build_object(
    'storage', (select jsonb_build_object('files', count(*), 'bytes', coalesce(sum((o.metadata->>'size')::bigint), 0))
      from storage.objects o where o.bucket_id = 'media'),
    'byOwner', coalesce((select jsonb_agg(jsonb_build_object('ownerId', q.owner_id, 'displayName', case when not companion_private.data_hidden(q.owner_id) then o.display_name end,
        'modelCents', q.model_cents, 'modelCalls', q.calls, 'hearSeconds', round(q.hear_ms / 1000.0), 'speakPoints', q.points,
        'cents', q.cents) order by q.cents desc, q.owner_id)
      from (
        select u.owner_id, sum(u.model_cents) as model_cents, sum(u.calls) as calls, sum(u.hear_ms) as hear_ms, sum(u.points) as points,
          sum(u.model_cents) + sum(u.hear_ms) / 3600000.0 * p.hear_cents_per_hour + sum(u.points) / 1000000.0 * p.speak_cents_per_million as cents
        from (
          -- Model calls, read the way companion_admin.spend reads the ledger (USD only, like the page).
          select t.owner_id, u.actual_cost_minor + coalesce((select sum(x.cost_delta_minor) from public.compute_ledger_entries x
              where x.transaction_id = t.id and x.entry_type = 'RECONCILIATION' and x.id <> u.id), 0) as model_cents,
            1 as calls, 0::bigint as hear_ms, 0::bigint as points
          from public.compute_transactions t
          join lateral (select e.* from public.compute_ledger_entries e
            where e.transaction_id = t.id and e.entry_type in ('SETTLEMENT', 'RECONCILIATION')
            order by e.sequence desc limit 1) u on true
          where t.currency = 'USD' and u.created_at >= t0 and u.created_at < t1
          union all
          select v.owner_id, 0, 0, case when v.kind = 'HEAR' then v.amount else 0 end, case when v.kind = 'SPEAK' then v.amount else 0 end
          from companion_private.voice_usage v where v.created_at >= t0 and v.created_at < t1) u
        group by u.owner_id order by 6 desc, u.owner_id limit 20) q
      left join public.owners o on o.id = q.owner_id), '[]'),
    'wallets', (select jsonb_build_object('checked', count(*),
        'mismatched', coalesce(jsonb_agg(jsonb_build_object('ownerId', w.owner_id, 'freeCredits', w.free_credits, 'paidCredits', w.paid_credits,
            'ledgerFree', coalesce(l.free, 0), 'ledgerPaid', coalesce(l.paid, 0)) order by w.owner_id)
          filter (where w.free_credits <> coalesce(l.free, 0) or w.paid_credits <> coalesce(l.paid, 0)), '[]'))
      from companion_private.wallets w
      left join (select owner_id, sum(delta_free) as free, sum(delta_paid) as paid from companion_private.wallet_entries group by owner_id) l
        on l.owner_id = w.owner_id));
end $$;

-- As in 0138.
create or replace function companion_admin.limits()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'owner', jsonb_build_object('dailyCalls', q.owner_daily_calls, 'dailyCostMinor', q.owner_daily_cost_minor, 'currency', q.currency),
    'awayDays', q.away_days,
    'today', jsonb_build_object(
      'cap', jsonb_build_object('enabled', c.enabled, 'dailyCostMinor', c.daily_cost_minor, 'currency', c.currency,
        'spentMinor', companion_private.platform_spent_today(),
        'reachedAt', h.last_at, 'changedAt', c.updated_at),
      'owners', coalesce((select jsonb_agg(jsonb_build_object('ownerId', x.subject, 'displayName', case when not companion_private.data_hidden(o.id) then o.display_name end, 'at', x.first_at) order by x.first_at desc)
        from (select * from companion_private.limit_hits where day = d.today and kind = 'OWNER' order by first_at desc limit 20) x
        left join public.owners o on o.id = x.subject::uuid), '[]'),
      'ownerCount', (select count(*) from companion_private.limit_hits where day = d.today and kind = 'OWNER'),
      'providers', coalesce((select jsonb_agg(jsonb_build_object('provider', x.subject, 'at', x.last_at) order by x.subject)
        from companion_private.limit_hits x where x.day = d.today and x.kind = 'PROVIDER'), '[]'),
      'keys', coalesce((select jsonb_agg(k.name order by k.name) from companion_private.model_keys k
        where k.used in ('STORED', 'ENV') and k.balance->'ok' = 'true' and k.balance->'enough' = 'false'), '[]')))
  from companion_private.chat_quota q cross join companion_private.platform_spend_cap c
    cross join (select (now() at time zone 'UTC')::date as today) d
    left join companion_private.limit_hits h on h.day = d.today and h.kind = 'PLATFORM'
$$;

-- As in 0089. A closed account's skill is off the shelf already (skill_live).
create or replace function companion_admin.kit()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'templates', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'summary', t.summary, 'name', t.name,
        'description', t.description, 'personality', t.personality, 'example', t.example, 'position', t.position,
        'enabled', t.enabled, 'updatedAt', t.updated_at) order by t.position, t.title, t.id)
      from companion_private.persona_templates t), '[]'),
    'skills', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'summary', s.summary, 'body', s.body,
        'position', s.position, 'enabled', s.enabled, 'updatedAt', s.updated_at, 'tool', s.tool,
        'usedBy', (select count(*) from companion_private.companion_skills k where k.skill_id = s.id)) order by s.position, s.title, s.id)
      from companion_private.skills s where s.author_id is null), '[]'),
    'shared', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'summary', s.summary, 'body', s.body,
        'status', s.status, 'note', s.review_note, 'authorId', s.author_id,
        'authorStatus', (select w.status from public.owners w where w.id = s.author_id),
        'author', (select companion_private.community_actor_json(a.id)->>'displayName' from public.community_actors a
          where a.owner_id = s.author_id and a.kind = 'HUMAN'),
        'createdAt', s.created_at, 'reviewedAt', s.reviewed_at,
        'usedBy', (select count(*) from companion_private.companion_skills k where k.skill_id = s.id),
        'reports', coalesce((select jsonb_agg(jsonb_build_object('reason', r.reason, 'details', r.details, 'at', r.created_at) order by r.created_at, r.owner_id)
          from companion_private.skill_reports r where r.skill_id = s.id), '[]')) order by s.place)
      from (select x.*, row_number() over (order by (x.status = 'PENDING') desc,
            exists(select 1 from companion_private.skill_reports r where r.skill_id = x.id) desc,
            case when x.status = 'PENDING' then x.created_at end asc, coalesce(x.reviewed_at, x.created_at) desc, x.id) as place
          from companion_private.skills x where x.author_id is not null and ((select companion_private.data_level()) <> 'NONE'
              or not exists(select 1 from public.owners z where z.id = x.author_id and z.status = 'DELETED'))) s
      where s.place <= 300), '[]'),
    'ownSkills', (select count(*) from companion_private.own_skills))
$$;

-- As in 0136, and not onto a Companion that was deleted meanwhile.
create or replace function companion_admin.picture_restore(p_name text, p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r companion_private.picture_reviews%rowtype;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('picture:' || p_name, 0));
  select * into r from companion_private.picture_reviews where object_name = p_name and outcome = 'REMOVED' for update;
  if not found or companion_private.data_hidden(r.owner_id) or exists(select 1 from public.companions c where c.id = r.companion_id and c.status = 'DELETED')
      or (r.post_id is null and not exists(select 1 from storage.objects f where f.bucket_id = 'media' and f.name = p_name)) then
    raise exception using errcode='P0001', message='image not found';
  end if;
  update companion_private.picture_reviews set outcome = 'FINE', reviewed_by = session_user, reviewed_at = now() where object_name = p_name;
  if r.post_id is not null then
    update companion_private.post_media set review_status = 'VISIBLE' where object_name = p_name;
  elsif r.companion_id is not null then
    update public.companions set avatar = 'upload:' || substr(p_name, 8), updated_at = now() where id = r.companion_id and avatar is null;
  else
    update public.owners set avatar_url = 'upload:' || substr(p_name, 8) where id = r.owner_id and avatar_url is null;
  end if;
  perform companion_private.admin_note('RESTORE_IMAGE', 'IMAGE', p_name, r.owner_id, p_reason,
    jsonb_strip_nulls(jsonb_build_object('post', r.post_id, 'companion', r.companion_id)));
  return jsonb_build_object('outcome', 'FINE');
end $$;

-- As in 0136.
create or replace function companion_admin.picture_open(p_name text, p_viewer uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if p_viewer is null or not exists(select 1 from auth.users u where u.id = p_viewer)
      or exists(select 1 from public.owners o where o.auth_user_id = p_viewer) then
    raise exception using errcode='22023', message='the image reviewer must be a sign-in that is no account in the app';
  end if;
  if not exists(select 1 from companion_private.public_pictures x where x.object_name = p_name)
      and not exists(select 1 from companion_private.picture_reviews r where r.object_name = p_name and r.outcome = 'REMOVED'
        and not companion_private.data_hidden(r.owner_id) and (companion_private.data_level() <> 'NONE'
          or not exists(select 1 from public.companions c where c.id = r.companion_id and c.status = 'DELETED'))) then
    raise exception using errcode='P0001', message='image not found';
  end if;
  delete from companion_private.media_review_grants where expires_at < now() - interval '90 days';
  insert into companion_private.media_review_grants(object_name, viewer, expires_at) values (p_name, p_viewer, now() + interval '10 minutes');
  return jsonb_build_object('path', p_name);
end $$;

-- ---------- what stays behind ----------

-- As in 0082, but the avatar a deleted Companion had is still its own: Storage does not let its Owner delete the
-- file or put another in its place, until somebody empties that Companion.
create or replace function public.media_avatar_unused(p_name text)
returns boolean language sql stable security definer set search_path='' as $$
  select public.media_is_avatar(p_name)
    and not exists(select 1 from public.owners o where o.avatar_url = 'upload:' || substr(p_name, 8))
    and not exists(select 1 from public.companions c where c.avatar = 'upload:' || substr(p_name, 8))
$$;

-- The same for one that had been taken down before its Companion was deleted. A rule of its own: the cleaner asks
-- media_avatar_unused, and is to have the file once somebody decided.
create function public.media_avatar_kept(p_name text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from companion_private.picture_reviews r join public.companions c on c.id = r.companion_id and c.status = 'DELETED'
      where r.object_name = p_name and r.post_id is null and r.outcome = 'REMOVED')
    and not exists(select 1 from companion_private.media_trash t where t.object_name = p_name)
$$;
alter policy media_delete on storage.objects
  using (bucket_id = 'media' and (public.media_can_delete(name)
    or (owner_id::text = (select auth.uid())::text and (public.media_avatar_unused(name) and not public.media_avatar_kept(name) or public.media_chat_unused(name)))));
revoke all on function public.media_avatar_kept(text) from public, anon, authenticated;
grant execute on function public.media_avatar_kept(text) to authenticated;

-- As in 0086: such a file does not count towards the 30 avatars its Owner may keep.
create or replace function public.media_can_upload(p_name text)
returns boolean language sql stable security definer set search_path='' as $$
  select (public.media_own(p_name)
    and split_part(p_name, '/', 1) in (select v.id::text from companion_private.media_actors() v(id))
    and not exists(select 1 from companion_private.post_media m where m.object_name = p_name)
    and (select count(*) from companion_private.media_actors() v(id) join storage.objects f
      on f.bucket_id = 'media' and f.name like v.id::text || '/%' where f.created_at > now() - interval '1 hour') < 60
    and (select count(*) from companion_private.media_actors() v(id) join storage.objects f
      on f.bucket_id = 'media' and f.name like v.id::text || '/%'
      where not exists(select 1 from companion_private.post_media m where m.object_name = f.name)) < 40)
  or (public.media_avatar_unused(p_name)
    and exists(select 1 from public.owners o where o.auth_user_id = (select auth.uid()) and o.status = 'ACTIVE')
    and (select count(*) filter (where not exists(select 1 from public.companions c where c.status = 'DELETED' and c.avatar = 'upload:' || substr(f.name, 8))
          and not public.media_avatar_kept(f.name)) < 30
        and count(*) filter (where f.created_at > now() - interval '1 hour') < 20
      from storage.objects f where f.bucket_id = 'media' and f.name like 'avatar/%'
        and f.owner_id::text = (select auth.uid())::text))
  or (public.media_chat_unused(p_name)
    and exists(select 1 from public.owners o where o.auth_user_id = (select auth.uid()) and o.status = 'ACTIVE')
    and (select count(*) filter (where f.created_at > now() - interval '1 hour') < 60
        and count(*) filter (where not exists(select 1 from companion_private.chat_images i where i.object_name = f.name)) < 40
      from storage.objects f where f.bucket_id = 'media' and f.name like 'chat/%'
        and f.owner_id::text = (select auth.uid())::text))
$$;

-- An import from before 0139 that still has the texts it was reviewed with.
create function companion_private.import_words(i companion_private.companion_imports)
returns boolean language sql stable security definer set search_path='' as $$
  select i.from_before and (jsonb_path_exists(i.normalized_draft, '$.candidates[*].value')
    or exists(select 1 from companion_private.import_findings f where f.import_id = i.id and f.safe_preview is not null))
$$;

-- Those a person can clear in one go: not one of a closed account or a deleted Companion, which are decided on one by
-- one, nor one still waiting for its Owner for less than 7 days.
create function companion_private.import_old(i companion_private.companion_imports)
returns boolean language sql stable security definer set search_path='' as $$
  select companion_private.import_words(i) and (i.status <> 'REVIEWABLE' or i.created_at < now() - interval '7 days')
    and not exists(select 1 from public.owners o where o.id = i.owner_id and o.status = 'DELETED')
    and not exists(select 1 from public.companions c where c.id = i.companion_id and c.status = 'DELETED')
$$;

-- The avatar files a Companion still has: the one it wears, and one an operator took down (unless another wears that:
-- then it is that one's).
create function companion_private.companion_faces(p_companion uuid)
returns setof text language sql stable security definer set search_path='' as $$
  select 'avatar/' || substr(c.avatar, 8) from public.companions c where c.id = p_companion and c.avatar like 'upload:%'
  union
  select r.object_name from companion_private.picture_reviews r join storage.objects f on f.bucket_id = 'media' and f.name = r.object_name
    where r.companion_id = p_companion and r.post_id is null and r.outcome = 'REMOVED'
      and not exists(select 1 from companion_private.media_trash t where t.object_name = r.object_name)
      and not exists(select 1 from public.companions w where w.id <> p_companion and w.avatar = 'upload:' || substr(r.object_name, 8))
$$;

-- A deleted Companion that still has something: a persona or public profile with words, an uploaded avatar, or
-- what it was once imported from.
create function companion_private.companion_left(c public.companions)
returns boolean language sql stable security definer set search_path='' as $$
  select c.status = 'DELETED' and (exists(select 1 from companion_private.companion_faces(c.id))
    or exists(select 1 from public.companion_identities i where i.companion_id = c.id and i.identity_document <> '{}')
    or exists(select 1 from public.social_personas p where p.companion_id = c.id and p.public_document <> '{}')
    or exists(select 1 from companion_private.companion_imports i where i.companion_id = c.id and companion_private.import_words(i)))
$$;

-- The page 数据处理: names and dates, none of the content. Deleted Companions, closed accounts nobody has
-- finished with, 分身 that have an account in the community, the last 20 accounts emptied; for the
-- controller also who was let in. `p_search`: a name, an address or a whole id.
create function companion_admin.data_left(p_search text default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_find text := nullif(lower(btrim(p_search)), ''); v_days integer := (select keep_days from companion_private.closed_account_policy);
begin
  perform companion_private.data_need('VIEW');
  return (with companions as (
      select c.id, c.owner_id, c.updated_at, o.status as owner_status, exists(select 1 from companion_private.companion_faces(c.id)) as avatar,
        companion_private.companion_is_twin(c.id) as twin, u.email,
        (select i.display_name from public.companion_identities i where i.companion_id = c.id order by i.version desc limit 1) as name,
        (select count(*) from public.companion_identities i where i.companion_id = c.id and i.identity_document <> '{}') as versions
      from public.companions c join public.owners o on o.id = c.owner_id left join auth.users u on u.id = o.auth_user_id
      where companion_private.companion_left(c)),
    found as (select x.*, row_number() over (order by x.updated_at desc, x.id) as n from companions x
      where v_find is null or strpos(lower(x.name), v_find) > 0 or strpos(lower(coalesce(x.email, '')), v_find) > 0 or v_find in (x.id::text, x.owner_id::text)),
    accounts as (
      select o.id, o.display_name, u.email, coalesce(o.closed_at, o.updated_at) as closed_at, a.approved_at, a.approved_by, a.started_at
      from public.owners o left join auth.users u on u.id = o.auth_user_id left join companion_private.account_purges a on a.owner_id = o.id
      where o.status = 'DELETED' and a.finished_at is null),
    closed as (select x.*, row_number() over (order by x.closed_at, x.id) as n from accounts x
      where v_find is null or strpos(lower(coalesce(x.display_name, '')), v_find) > 0 or strpos(lower(coalesce(x.email, '')), v_find) > 0 or v_find = x.id::text)
    select jsonb_build_object('keepDays', v_days,
      'companions', jsonb_build_object('count', (select count(*) from companions), 'more', (select count(*) > 50 from found),
        'items', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'displayName', f.name, 'ownerId', f.owner_id, 'email', f.email,
          'ownerStatus', f.owner_status, 'deletedAt', f.updated_at, 'versions', f.versions, 'avatar', f.avatar, 'twin', f.twin) order by f.n) from found f where f.n <= 50), '[]')),
      'accounts', jsonb_build_object('count', (select count(*) from accounts), 'more', (select count(*) > 50 from closed),
        'items', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'displayName', c.display_name, 'email', c.email, 'closedAt', c.closed_at,
          'due', c.closed_at + make_interval(days => v_days) <= now(), 'approvedAt', c.approved_at, 'approvedBy', c.approved_by, 'startedAt', c.started_at)
          order by c.n) from closed c where c.n <= 50), '[]')),
      'twins', coalesce((select jsonb_agg(q.item order by q.created_at, q.id) from (
        select t.id, t.created_at, jsonb_build_object('twinId', t.id, 'companionId', c.id, 'ownerId', c.owner_id, 'status', t.status,
          'displayName', (select i.display_name from public.companion_identities i where i.id = c.current_identity_version_id)) as item
        from public.social_twins t join public.companions c on c.id = t.companion_id join public.owners o on o.id = c.owner_id
        where c.status <> 'DELETED' and o.status <> 'DELETED' and companion_private.companion_is_twin(c.id)
        order by t.created_at, t.id limit 100) q), '[]'),
      'oldImports', (select count(*) from companion_private.companion_imports i where companion_private.import_old(i)),
      'files', (select count(*) from companion_private.media_trash),
      'voices', (select count(*) from companion_private.owner_voices v join companion_private.account_purges a on a.owner_id = v.owner_id),
      'recent', coalesce((select jsonb_agg(jsonb_build_object('ownerId', q.owner_id, 'approvedBy', q.approved_by, 'finishedAt', q.finished_at,
          'rows', (select coalesce(sum(value::integer), 0) from jsonb_each_text(q.counts) where key <> 'files'),
          'files', coalesce((q.counts->>'files')::integer, 0)) order by q.finished_at desc)
        from (select * from companion_private.account_purges where finished_at is not null order by finished_at desc limit 20) q), '[]'),
      'people', case when companion_private.data_controller() then coalesce((select jsonb_agg(jsonb_build_object('login', r.rolname,
          'supervisor', pg_catalog.pg_has_role(r.oid, 'companion_admin', 'MEMBER'), 'controller', pg_catalog.pg_has_role(r.oid, 'companion_controller', 'MEMBER'),
          'level', case when pg_catalog.pg_has_role(r.oid, 'companion_controller', 'MEMBER') then 'CLEAR' else coalesce(d.level, 'NONE') end,
          'grantedAt', d.granted_at) order by r.rolname)
        from pg_catalog.pg_roles r left join companion_private.data_access d on d.role_oid = r.oid and d.login = r.rolname
        where r.rolcanlogin and not r.rolsuper and not pg_catalog.pg_has_role(r.oid, (select t.relowner from pg_catalog.pg_class t
            where t.oid = 'companion_private.data_access'::regclass), 'MEMBER')
          and (pg_catalog.pg_has_role(r.oid, 'companion_admin', 'MEMBER') or pg_catalog.pg_has_role(r.oid, 'companion_support', 'MEMBER'))), '[]') end));
end $$;

-- What a deleted Companion's persona and public profile said, every version, and what it was imported from. Like reading a private chat: a reason, and a line in the log.
create function companion_admin.deleted_companion_read(p_companion uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c public.companions%rowtype;
begin
  perform companion_private.data_need('VIEW');
  select * into c from public.companions where id = p_companion and status = 'DELETED';
  if not found then raise exception using errcode='P0001', message='deleted companion not found'; end if;
  perform companion_private.admin_note('READ_DELETED_COMPANION', 'COMPANION', c.id::text, c.owner_id, p_reason);
  return jsonb_build_object('id', c.id, 'ownerId', c.owner_id, 'deletedAt', c.updated_at, 'avatar', exists(select 1 from companion_private.companion_faces(c.id)),
    'personas', coalesce((select jsonb_agg(jsonb_build_object('version', i.version, 'displayName', i.display_name, 'createdAt', i.created_at,
      'document', i.identity_document) order by i.version desc) from public.companion_identities i where i.companion_id = c.id), '[]'),
    'profiles', coalesce((select jsonb_agg(jsonb_build_object('version', p.version, 'displayName', p.display_name, 'handle', p.handle,
      'document', p.public_document) order by p.version desc) from public.social_personas p where p.companion_id = c.id), '[]'),
    'imports', coalesce((select jsonb_agg(jsonb_build_object('field', q.field, 'value', q.value) order by q.created_at, q.n) from (
      select i.created_at, x.n, x.value->>'field' as field, x.value->'value' as value
        from companion_private.companion_imports i, jsonb_array_elements(i.normalized_draft->'candidates') with ordinality x(value, n)
        where i.companion_id = c.id and i.from_before and x.value ? 'value'
      union all
      select i.created_at, 1000000, f.finding_type, to_jsonb(f.safe_preview) from companion_private.companion_imports i
        join companion_private.import_findings f on f.import_id = i.id and f.safe_preview is not null
        where i.companion_id = c.id and i.from_before) q), '[]'));
end $$;

-- Empties them, and hands the uploaded avatar's file to the cleaner. The rows stay, with the names: the
-- ledger, the audit log and withdrawn posts point at them.
create function companion_admin.deleted_companion_clear(p_companion uuid, p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare c public.companions%rowtype; v_faces text[];
begin
  perform companion_private.data_need('CLEAR');
  -- The Owner first, as account_purge_step does.
  perform 1 from public.owners where id = (select owner_id from public.companions where id = p_companion) for update;
  select * into c from public.companions where id = p_companion and status = 'DELETED' for update;
  if not found then raise exception using errcode='P0001', message='deleted companion not found'; end if;
  if not companion_private.companion_left(c) then raise exception using errcode='55000', message='nothing left to delete'; end if;
  v_faces := array(select companion_private.companion_faces(c.id));
  -- updated_at stays: it is the day the Companion was deleted.
  update public.companions set avatar = null where id = c.id and avatar is not null;
  update public.companion_identities set identity_document = '{}' where companion_id = c.id and identity_document <> '{}';
  update public.social_personas set public_document = '{}' where companion_id = c.id and public_document <> '{}';
  perform companion_private.import_forget(i.id) from companion_private.companion_imports i where i.companion_id = c.id;
  insert into companion_private.media_trash(object_name) select f.name from storage.objects f
    where f.bucket_id = 'media' and f.name = any(v_faces) and public.media_avatar_unused(f.name) on conflict do nothing;
  perform companion_private.admin_note('CLEAR_DELETED_COMPANION', 'COMPANION', c.id::text, c.owner_id, p_reason);
end $$;

-- The texts imports from before 0139 were reviewed with, all of them at once (import_old). Of an approved one, what the
-- Owner ticked lives in the Companion; one never approved goes whole, and its text is nowhere else.
create function companion_admin.old_imports_clear(p_reason text)
returns integer language plpgsql security definer set search_path='' as $$
declare v_old uuid[]; n integer;
begin
  perform companion_private.data_need('CLEAR');
  v_old := array(select i.id from companion_private.companion_imports i where companion_private.import_old(i) for update);
  n := coalesce(array_length(v_old, 1), 0);
  if n = 0 then raise exception using errcode='55000', message='nothing left to delete'; end if;
  delete from companion_private.companion_imports where id = any(v_old) and status = 'REVIEWABLE';
  perform companion_private.import_forget(id) from unnest(v_old) id;
  perform companion_private.admin_note('CLEAR_OLD_IMPORTS', 'IMPORTS', 'from_before', null, p_reason, jsonb_build_object('imports', n));
  return n;
end $$;

-- Decides that a closed account's content goes: the API server deletes it within the hour. Any day, not only
-- after the days to be reminded: its Owner may have asked for it.
create function companion_admin.closed_account_clear(p_owner uuid, p_reason text)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform companion_private.data_need('CLEAR');
  perform 1 from public.owners where id = p_owner and status = 'DELETED' for update;
  if not found then raise exception using errcode='P0001', message='closed account not found'; end if;
  insert into companion_private.account_purges(owner_id) values (p_owner) on conflict do nothing;
  if not found then raise exception using errcode='55000', message='already decided'; end if;
  perform companion_private.admin_note('CLEAR_CLOSED_ACCOUNT', 'OWNER', p_owner::text, p_owner, p_reason);
end $$;

-- Takes the decision back, as long as the server has not begun.
create function companion_admin.closed_account_keep(p_owner uuid, p_reason text)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform companion_private.data_need('CLEAR');
  -- The lock account_purge_step takes: it either has begun, or finds the decision gone.
  perform 1 from public.owners where id = p_owner for update;
  delete from companion_private.account_purges where owner_id = p_owner and started_at is null;
  if not found then raise exception using errcode='55000', message='nothing waiting to be taken back'; end if;
  perform companion_private.admin_note('KEEP_CLOSED_ACCOUNT', 'OWNER', p_owner::text, p_owner, p_reason);
end $$;

create function companion_admin.closed_account_days_set(p_days integer, p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare v_before integer;
begin
  perform companion_private.data_need('CLEAR');
  if p_days is null or p_days not between 1 and 3650 then raise exception using errcode='22023', message='invalid number of days'; end if;
  select keep_days into v_before from companion_private.closed_account_policy for update;
  update companion_private.closed_account_policy set keep_days = p_days, updated_at = now();
  perform companion_private.admin_note('CLOSED_ACCOUNT_DAYS', 'CLOSED_ACCOUNTS', 'keep_days', null, p_reason,
    jsonb_build_object('before', v_before, 'days', p_days));
end $$;

-- Lets an operator in, changes what they may do, or shuts them out ('NONE'). The controller's alone.
create function companion_admin.data_access_set(p_login text, p_level text, p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare v_role oid; v_before text;
begin
  if not companion_private.data_controller() then raise exception using errcode='42501', message='only the controller decides'; end if;
  if p_level is null or p_level not in ('NONE', 'VIEW', 'CLEAR') then raise exception using errcode='22023', message='invalid level'; end if;
  select level into v_before from companion_private.data_access where login = p_login for update;
  if p_level = 'NONE' then
    delete from companion_private.data_access where login = p_login;
    if not found then raise exception using errcode='55000', message='was not let in'; end if;
  else
    select r.oid into v_role from pg_catalog.pg_roles r where r.rolname = p_login and r.rolcanlogin
      and (pg_catalog.pg_has_role(r.oid, 'companion_admin', 'MEMBER') or pg_catalog.pg_has_role(r.oid, 'companion_support', 'MEMBER'));
    if v_role is null then raise exception using errcode='P0001', message='operator not found'; end if;
    if pg_catalog.pg_has_role(v_role, 'companion_controller', 'MEMBER') then raise exception using errcode='55000', message='is the controller'; end if;
    insert into companion_private.data_access(login, role_oid, level) values (p_login, v_role, p_level)
      on conflict (login) do update set role_oid = excluded.role_oid, level = excluded.level, granted_by = session_user, granted_at = now();
  end if;
  perform companion_private.admin_note('DATA_ACCESS', 'DATA_ACCESS', p_login, null, p_reason,
    jsonb_build_object('before', coalesce(v_before, 'NONE'), 'level', p_level));
end $$;

revoke all on function companion_private.data_controller(), companion_private.data_level(), companion_private.data_need(text),
  companion_private.data_hidden(uuid), companion_private.companion_left(public.companions),
  companion_private.import_words(companion_private.companion_imports), companion_private.import_old(companion_private.companion_imports),
  companion_private.companion_faces(uuid), companion_admin.old_imports_clear(text),
  companion_admin.data_left(text), companion_admin.deleted_companion_read(uuid, text), companion_admin.deleted_companion_clear(uuid, text),
  companion_admin.closed_account_clear(uuid, text), companion_admin.closed_account_keep(uuid, text),
  companion_admin.closed_account_days_set(integer, text), companion_admin.data_access_set(text, text, text)
  from public, anon, authenticated;
-- A 客服 may be let in too. Whoever was not is refused inside each of them.
grant execute on function companion_admin.data_left(text), companion_admin.deleted_companion_read(uuid, text), companion_admin.deleted_companion_clear(uuid, text), companion_admin.old_imports_clear(text),
  companion_admin.closed_account_clear(uuid, text), companion_admin.closed_account_keep(uuid, text), companion_admin.closed_account_days_set(integer, text)
  to companion_admin, companion_support;
grant execute on function companion_admin.data_access_set(text, text, text) to companion_admin;

insert into companion_private.schema_migrations(name) values ('202612240144_data_control');
commit;
