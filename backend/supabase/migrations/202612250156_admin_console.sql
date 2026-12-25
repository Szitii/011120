begin;

-- The admin console (0.11.0). In the order of what matters:
--
--  1. People in danger. A crisis event stays open until an operator says they have dealt with it, and every page
--     counts the people whose serious ones are open. Closing one closes everything of that person the operator had
--     on the page, and nothing that came in meanwhile.
--  2. Unanswered requests for help. A system notice in the conversation is not an answer: who waits is decided by
--     the last message that is not one. The queue starts with who waits longest.
--  3. What the operators asked for: the balance of one Owner, a search by the names and ids people use, older posts,
--     the text of a shared post in a reported private message, a whole page of pictures in one click, a picture passed
--     by mistake, a person's public name and introduction, the log by operator and by action; and lifting a punishment
--     tells the person too.
--  4. Speed: the pictures nobody has looked at, and a month of spending, no longer read everything there ever was.
--
-- Nothing here deletes or empties by itself, and events from before this stay open: a person looks at them.

-- ---------- 1. people in danger ----------

alter table companion_private.crisis_events
  add column handled_at timestamptz,
  add column handled_by text,
  -- What the operator did, in their words. Never shown to the Owner.
  add column handled_note text check (char_length(btrim(handled_note)) between 1 and 500),
  add constraint crisis_events_handled check ((handled_at is null) = (handled_by is null) and (handled_at is null) = (handled_note is null));
-- Counted for every page of the console.
create index crisis_events_waiting on companion_private.crisis_events(created_at, owner_id) where handled_at is null and level = 'HIGH';
-- One person's: how many before this one, and which are open.
create index crisis_events_person on companion_private.crisis_events(owner_id, created_at, id);

create function companion_private.crisis_event_json(e companion_private.crisis_events)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id', e.id, 'createdAt', e.created_at, 'level', e.level, 'category', e.category,
    'notified', e.notified, 'chatId', e.chat_id, 'messageId', e.message_id,
    'owner', (select jsonb_build_object('id', e.owner_id, 'displayName', o.display_name, 'status', o.status) from public.owners o where o.id = e.owner_id),
    'companion', case when e.companion_id is null then null else jsonb_build_object('id', e.companion_id, 'displayName',
      (select i.display_name from public.companions c join public.companion_identities i on i.id = c.current_identity_version_id
        where c.id = e.companion_id)) end,
    'members', case when e.chat_id is null then '[]'::jsonb else companion_private.chat_members_json(e.chat_id) end,
    'before', (select count(*) from companion_private.crisis_events y where y.owner_id = e.owner_id and (y.created_at, y.id) < (e.created_at, e.id)),
    'handledAt', e.handled_at, 'handledBy', e.handled_by, 'handledNote', e.handled_note)
$$;

-- As in 0144, with who dealt with each one.
create or replace function companion_admin.crisis_page(p_before_at timestamptz default null, p_before_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare items jsonb; n integer;
begin
  if (p_before_at is null) <> (p_before_id is null) then raise exception using errcode='22023', message='invalid cursor'; end if;
  select coalesce(jsonb_agg(companion_private.crisis_event_json(q) order by q.created_at desc, q.id desc), '[]') into items
  from (select x.* from companion_private.crisis_events x
    where (p_before_at is null or (x.created_at, x.id) < (p_before_at, p_before_id))
      and ((select companion_private.data_level()) <> 'NONE' or not exists(select 1 from public.owners z where z.id = x.owner_id and z.status = 'DELETED'))
    order by x.created_at desc, x.id desc limit 51) q;
  n := jsonb_array_length(items);
  if n > 50 then items := items - 50; end if;
  return jsonb_build_object('items', items, 'next', case when n > 50 then jsonb_build_object(
    'at', items->49->>'createdAt', 'id', items->49->>'id') end);
end $$;

-- Who nobody has dealt with yet, one line a person: the newest of their most serious open events, how many are open
-- (`waiting`), since when (`since`: of the serious ones, where there are any) and up to when the list goes (`seen`, for
-- crisis_handle). Serious ones first, then who waits longest. 100 at most: they leave the list as they are dealt with.
create function companion_admin.crisis_waiting()
returns jsonb language sql stable security definer set search_path='' as $$
  with open as (
    select x.* from companion_private.crisis_events x where x.handled_at is null
      and ((select companion_private.data_level()) <> 'NONE' or not exists(select 1 from public.owners z where z.id = x.owner_id and z.status = 'DELETED'))),
  people as (
    select owner_id, count(*) as waiting, max(created_at) as seen, bool_or(level = 'HIGH') as serious,
      coalesce(min(created_at) filter (where level = 'HIGH'), min(created_at)) as since
    from open group by owner_id),
  listed as (select p.*, row_number() over (order by p.serious desc, p.since, p.owner_id) as n from people p order by n limit 101)
  select jsonb_build_object('more', count(*) > 100, 'items', coalesce(jsonb_agg(companion_private.crisis_event_json(e)
      || jsonb_build_object('waiting', l.waiting, 'since', l.since, 'seen', l.seen) order by l.n) filter (where l.n <= 100), '[]'))
  from listed l cross join lateral (select x from companion_private.crisis_events x where x.owner_id = l.owner_id and x.handled_at is null
    order by (x.level = 'HIGH') desc, x.created_at desc, x.id desc limit 1) q(e)
$$;

-- "已处理": this person has been looked after. Closes all their open events up to p_seen, the newest one the operator's
-- page knew of: what they wrote after that is still to be looked at.
create function companion_admin.crisis_handle(p_id uuid, p_seen timestamptz, p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_reason text := companion_private.admin_reason(p_reason); v_owner uuid; n integer;
begin
  if p_seen is null then raise exception using errcode='22023', message='invalid moment'; end if;
  select owner_id into v_owner from companion_private.crisis_events where id = p_id;
  if not found or companion_private.data_hidden(v_owner) then raise exception using errcode='P0001', message='crisis event not found'; end if;
  update companion_private.crisis_events set handled_at = now(), handled_by = session_user, handled_note = v_reason
    where owner_id = v_owner and handled_at is null and created_at <= p_seen;
  get diagnostics n = row_count;
  if n = 0 then
    raise exception using errcode='55000', message='crisis already handled by ' || coalesce((select x.handled_by from companion_private.crisis_events x
      where x.owner_id = v_owner and x.handled_at is not null order by x.handled_at desc limit 1), '?');
  end if;
  perform companion_private.admin_note('HANDLE_CRISIS', 'CRISIS', p_id::text, v_owner, v_reason, jsonb_build_object('events', n));
  return jsonb_build_object('handled', n);
end $$;

-- As in 0136, but the five an hour are of the ones nobody has dealt with: what somebody says after 已处理 is always written down.
create or replace function public.chat_crisis_refused(p_chat uuid, p_level text, p_category text, p_notice text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner(); c companion_private.chats%rowtype; f uuid; v_notify boolean;
begin
  select * into c from companion_private.chats where id = p_chat and owner_id = o;
  if not found then raise exception using errcode='P0001', message='chat not found'; end if;
  -- One at a time per Owner, so two messages cannot both send the notice.
  f := companion_private.support_of(o);
  perform 1 from companion_private.feedback where id = f for update;
  v_notify := p_level = 'HIGH' and nullif(btrim(coalesce(p_notice, '')), '') is not null
    and not exists(select 1 from companion_private.crisis_events x where x.owner_id = o and x.notified and x.created_at > now() - interval '24 hours');
  if not v_notify and (select count(*) from companion_private.crisis_events x where x.owner_id = o and x.message_id is null and x.level = p_level and x.handled_at is null
      and x.created_at > now() - interval '1 hour') >= 5 then return jsonb_build_object('recorded', false, 'notified', false); end if;
  insert into companion_private.crisis_events(owner_id, chat_id, companion_id, level, category, notified)
    values (o, c.id, c.direct_companion_id, p_level, p_category, v_notify);
  if v_notify then
    insert into companion_private.feedback_messages(feedback_id, author, operator, body)
      values (f, 'NOTICE', 'system', companion_private.feedback_body(p_notice));
    update companion_private.feedback set updated_at = now() where id = f;
  end if;
  return jsonb_build_object('recorded', true, 'notified', v_notify);
end $$;

-- ---------- 2. unanswered requests for help ----------

-- Since when a person waits for the team: their first message after our last answer, or after the conversation was
-- last closed. (Closed without an answer and opened again by an operator: their last message.)
create function companion_private.feedback_waiting_since(p_feedback uuid)
returns timestamptz language sql stable security definer set search_path='' as $$
  select coalesce(min(m.created_at) filter (where m.created_at > a.answered), max(m.created_at))
  from companion_private.feedback_messages m cross join (select coalesce(greatest(
      (select max(t.created_at) from companion_private.feedback_messages t where t.feedback_id = p_feedback and t.author = 'TEAM'),
      (select max(l.created_at) from companion_private.admin_log l
        where l.target_type = 'FEEDBACK' and l.target_id = p_feedback::text and l.action = 'FEEDBACK_CLOSE')), '-infinity') as answered) a
  where m.feedback_id = p_feedback and m.author = 'OWNER'
$$;

-- As in 0144. A notice is no answer. With p_waiting the ones who wait longest come first, and the cursor goes on
-- from `waitingSince`; every other list has the newest first.
create or replace function companion_admin.feedback_page(p_status text, p_waiting boolean DEFAULT false, p_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_id uuid DEFAULT NULL::uuid, p_one uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with w as (
    select f.id, f.updated_at, coalesce((select m.author from companion_private.feedback_messages m where m.feedback_id = f.id and m.author <> 'NOTICE'
      order by m.created_at desc, m.id desc limit 1) = 'OWNER', false) as waiting
    from companion_private.feedback f
    where ((select companion_private.data_level()) <> 'NONE' or not exists(select 1 from public.owners z where z.id = f.owner_id and z.status = 'DELETED')) and ((p_one is not null and f.id = p_one)
      or (p_one is null and f.status = p_status and (coalesce(p_waiting, false) or p_at is null or (f.updated_at, f.id) < (p_at, p_id))
        -- A thread nobody wrote in (an Owner who only marked the official chat as read has one) is no work for anyone.
        and exists(select 1 from companion_private.feedback_messages m where m.feedback_id = f.id)))),
  queue as (
    select w.id, w.waiting, companion_private.feedback_waiting_since(w.id) as at from w
    where p_one is null and coalesce(p_waiting, false) and w.waiting),
  page as (
    select q.id, q.at, q.waiting, row_number() over (order by q.at, q.id) as n from queue q where p_at is null or (q.at, q.id) > (p_at, p_id)
    union all
    select w.id, w.updated_at, w.waiting, row_number() over (order by w.updated_at desc, w.id desc) from w
    where p_one is not null or not coalesce(p_waiting, false)
    order by n limit 51),
  t as (select f.*, p.waiting, p.n from page p join companion_private.feedback f on f.id = p.id where p.n <= 50)
  select jsonb_build_object(
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'status', t.status, 'waiting', t.waiting, 'appVersion', t.app_version, 'platform', t.platform,
          'createdAt', t.created_at, 'updatedAt', t.updated_at, 'waitingSince', case when t.waiting then companion_private.feedback_waiting_since(t.id) end,
          'owner', (select jsonb_build_object('id', o.id, 'email', u.email, 'displayName', o.display_name, 'status', o.status)
            from public.owners o join auth.users u on u.id = o.auth_user_id where o.id = t.owner_id),
          'more', (select count(*) > 100 from companion_private.feedback_messages m where m.feedback_id = t.id),
          'messages', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'author', q.author, 'operator', q.operator, 'body', q.body,
              'createdAt', q.created_at) order by q.created_at, q.id)
            from (select m.* from companion_private.feedback_messages m where m.feedback_id = t.id
              order by m.created_at desc, m.id desc limit 100) q), '[]')) order by t.n) from t), '[]'),
    'next', (select jsonb_build_object('at', x.at, 'id', x.id) from page x where x.n = 50 and exists(select 1 from page y where y.n = 51)))
$function$;

-- As in 0144, and: people with a serious crisis event nobody has dealt with (`crisis`, the oldest from `crisisSince`), and
-- for a 主管 (null for a 客服) the requests to read a chat (`access`), and the shared skills to look at (`skills`: handed
-- in, or on the shelf and reported).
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
      and (select m.author from companion_private.feedback_messages m where m.feedback_id = f.id and m.author <> 'NOTICE'
        order by m.created_at desc, m.id desc limit 1) = 'OWNER'),
    'access', case when companion_private.admin_supervisor() then (select count(*) from companion_private.chat_access_requests r
      where r.status = 'PENDING' and not companion_private.data_hidden(r.owner_id)) end,
    'skills', case when companion_private.admin_supervisor() then (select count(*) from companion_private.skills s
      where s.author_id is not null and (s.status = 'PENDING' or (s.status = 'APPROVED' and exists(select 1 from companion_private.skill_reports r where r.skill_id = s.id)))
        and not companion_private.data_hidden(s.author_id)) end)
  || (select jsonb_build_object('crisis', count(distinct x.owner_id), 'crisisSince', min(x.created_at))
    from companion_private.crisis_events x where x.handled_at is null and x.level = 'HIGH'
      and ((select companion_private.data_level()) <> 'NONE' or not exists(select 1 from public.owners z where z.id = x.owner_id and z.status = 'DELETED')))
$$;

-- ---------- 3. one Owner ----------

-- What an Owner has in credits, and the last 30 movements. Only looks: wallet_for() would open a wallet and book the
-- welcome gift. `wallet` null: none yet. Null: an account that is closed, for one who was not let in.
create function companion_admin.owner_wallet(p_owner uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select case when not companion_private.data_hidden(p_owner) then jsonb_build_object(
    'enabled', (select p.enabled from companion_private.wallet_policy p),
    'wallet', (select jsonb_build_object('freeCredits', w.free_credits, 'paidCredits', w.paid_credits, 'state', w.state)
      from companion_private.wallets w where w.owner_id = p_owner),
    'entries', coalesce((select jsonb_agg(jsonb_build_object('at', e.created_at, 'kind', e.kind, 'purpose', e.purpose, 'free', e.delta_free, 'paid', e.delta_paid,
        'note', e.note, 'operator', e.operator) order by e.id desc)
      from (select * from companion_private.wallet_entries x where x.owner_id = p_owner order by x.id desc limit 30) e), '[]')) end
$$;

-- As in 0096, and says what was really booked (`credits`): a deduction stops at 0.
create or replace function companion_admin.wallet_adjust(p_owner uuid, p_credits bigint, p_reason text, p_request uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare w companion_private.wallets%rowtype; v_delta bigint; l companion_private.support_limits%rowtype; v_reason text := companion_private.admin_reason(p_reason);
begin
  if p_credits is null or p_credits = 0 or abs(p_credits) > 100000000 or p_request is null then
    raise exception using errcode='22023', message='credits must be a non-zero whole number';
  end if;
  if not exists(select 1 from public.owners where id = p_owner) then
    raise exception using errcode='P0001', message='owner not found';
  end if;
  -- A 客服 stays within the limits a 主管 set: per change, and in all their changes of the UTC day.
  if not companion_private.admin_supervisor() then
    perform pg_advisory_xact_lock(hashtextextended('credit-limit:' || session_user, 0));
    select * into l from companion_private.support_limits;
    if abs(p_credits) > l.credits_per_action or abs(p_credits) + coalesce((select sum(abs((x.detail->>'credits')::bigint))
        from companion_private.admin_log x where x.action = 'WALLET_ADJUST' and x.operator = session_user
          and x.created_at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC'), 0) > l.credits_per_day then
      raise exception using errcode='55000', message='over the credit limit';
    end if;
  end if;
  w := companion_private.wallet_for(p_owner);
  v_delta := greatest(p_credits, -w.free_credits);
  if not companion_private.wallet_book(p_owner, 'ADJUST', p_request::text, v_delta, 0, null, null, null, v_reason) then
    raise exception using errcode='55000', message='this adjustment was already made';
  end if;
  perform companion_private.admin_note('WALLET_ADJUST', 'OWNER', p_owner::text, p_owner, v_reason,
    jsonb_build_object('credits', v_delta, 'before', w.free_credits));
  return jsonb_build_object('freeCredits', w.free_credits + v_delta, 'paidCredits', w.paid_credits, 'credits', v_delta);
end $$;

-- As in 0144, and by what people call each other: a Companion's name, a user name in the community (with or without
-- @), a person's name there, and the id of a Companion or of a community account. A deleted Companion finds its Owner
-- only for one who was let in.
create or replace function companion_admin.owners(p_search text default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_find text := nullif(lower(btrim(p_search)), ''); v_handle text := nullif(ltrim(lower(btrim(p_search)), '@'), '');
  v_let_in boolean := companion_private.data_level() <> 'NONE';
begin
  return (select jsonb_build_object('items', coalesce(jsonb_agg(q.item order by q.n) filter (where q.n <= 100), '[]'),
    'more', count(*) > 100)
  from (
    select row_number() over (order by o.created_at desc, o.id desc) as n,
      jsonb_build_object('id', o.id, 'email', u.email, 'displayName', o.display_name, 'status', o.status, 'createdAt', o.created_at,
        'companions', (select count(*) from public.companions c where c.owner_id = o.id and c.status <> 'DELETED'),
        'posts', (select count(*) from public.community_posts p join public.community_actors a on a.id = p.actor_id
          where a.owner_id = o.id and p.deleted_at is null)) as item
    from public.owners o join auth.users u on u.id = o.auth_user_id
    where (o.status <> 'DELETED' or v_let_in) and (v_find is null
      or strpos(lower(coalesce(u.email, '')), v_find) > 0
      or strpos(lower(coalesce(o.display_name, '')), v_find) > 0
      or o.id::text = v_find
      or o.id in (select c.owner_id from public.companions c left join public.companion_identities i on i.id = c.current_identity_version_id
        where (c.status <> 'DELETED' or v_let_in) and (c.id::text = v_find or strpos(lower(i.display_name), v_find) > 0))
      or o.id in (select c.owner_id from public.social_personas s join public.companions c on c.id = s.companion_id
        where (c.status <> 'DELETED' or v_let_in) and strpos(lower(s.handle), v_handle) > 0)
      or o.id in (select a.owner_id from public.community_actors a left join public.social_twins t on t.id = a.social_twin_id
          left join public.companions c on c.id = t.companion_id
        where (c.id is null or c.status <> 'DELETED' or v_let_in) and (a.id::text = v_find or strpos(lower(a.human_display_name), v_find) > 0
          or (a.kind = 'HUMAN' and 'human_' || replace(a.id::text, '-', '') = v_handle))))
    order by 1 limit 101) q);
end $$;

-- 30 posts or comments of an Owner and their Companions, newest first, after the cursor (createdAt, id).
create function companion_private.owner_content_page(p_owner uuid, p_type text, p_at timestamptz default null, p_id uuid default null)
returns jsonb language sql stable security definer set search_path='' as $$
  with x as (
    (select p.created_at, p.id, jsonb_build_object('id', p.id, 'author', companion_private.community_actor_json(p.actor_id) - '{bio,avatar}'::text[],
        'body', case when p.deleted_at is null and p.visibility = 'PRIVATE' then '（仅作者自己可见，不显示正文）' else p.body end,
        'source', p.source, 'createdAt', p.created_at, 'deletedAt', p.deleted_at,
        'images', (select count(*) from companion_private.post_media m where m.post_id = p.id),
        'removedByAdmin', p.deleted_at is not null and p.body = companion_private.admin_removed_text()) as item
      from public.community_posts p join public.community_actors a on a.id = p.actor_id
      where p_type = 'POST' and a.owner_id = p_owner and (p_at is null or (p.created_at, p.id) < (p_at, p_id))
      order by p.created_at desc, p.id desc limit 31)
    union all
    (select c.created_at, c.id, jsonb_build_object('id', c.id, 'postId', c.post_id,
        'author', companion_private.community_actor_json(c.actor_id) - '{bio,avatar}'::text[],
        'body', case when (c.deleted_at is null or c.removed_by_post_author) and exists(select 1 from public.community_posts p where p.id = c.post_id and p.visibility = 'PRIVATE')
          then '（在一条仅作者自己可见的帖子下，不显示正文）' else c.body end,
        'source', c.source, 'createdAt', c.created_at, 'deletedAt', c.deleted_at,
        'removedByAdmin', c.deleted_at is not null and c.body = companion_private.admin_removed_text(), 'removedByPostAuthor', c.removed_by_post_author)
      from public.community_comments c join public.community_actors a on a.id = c.actor_id
      where p_type = 'COMMENT' and a.owner_id = p_owner and (p_at is null or (c.created_at, c.id) < (p_at, p_id))
      order by c.created_at desc, c.id desc limit 31)),
  n as (select x.*, row_number() over (order by x.created_at desc, x.id desc) as n from x)
  select jsonb_build_object('items', coalesce(jsonb_agg(n.item order by n.n) filter (where n.n <= 30), '[]'),
    'next', case when count(*) > 30 then (select jsonb_build_object('at', m.created_at, 'id', m.id) from n m where m.n = 30) end)
  from n
$$;

-- As in 0144, and: where the older posts and comments go on (`postsNext`, `commentsNext`, for owner_content), how many
-- pictures a post has, and their conversation with the team (`supportId`), if anything was said in it.
create or replace function companion_admin.owner_detail(p_owner uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select case when companion_private.data_hidden(o.id) then jsonb_build_object('hidden', true,
    'owner', jsonb_build_object('id', o.id, 'email', null, 'displayName', null, 'status', o.status, 'createdAt', o.created_at,
      'birthDate', null, 'minor', false), 'companions', '[]'::jsonb, 'posts', '[]'::jsonb, 'comments', '[]'::jsonb)
  else (select jsonb_build_object('hidden', false,
    'owner', jsonb_build_object('id', o.id, 'email', u.email, 'displayName', o.display_name, 'status', o.status,
      'createdAt', o.created_at) || companion_private.owner_birth_date_json(o.id),
    'companions', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'status', c.status, 'displayName', i.display_name,
        'twinId', t.id, 'twinStatus', t.status, 'actorId', a.id) order by c.created_at, c.id)
      from public.companions c left join public.companion_identities i on i.id = c.current_identity_version_id
        left join public.social_twins t on t.companion_id = c.id
        left join public.community_actors a on a.social_twin_id = t.id
      where c.owner_id = o.id and (c.status <> 'DELETED' or (select companion_private.data_level()) <> 'NONE')), '[]'),
    'posts', p.p->'items', 'postsNext', p.p->'next', 'comments', c.c->'items', 'commentsNext', c.c->'next',
    'supportId', (select f.id from companion_private.feedback f where f.owner_id = o.id
      and exists(select 1 from companion_private.feedback_messages m where m.feedback_id = f.id)))
    from companion_private.owner_content_page(o.id, 'POST') p(p), companion_private.owner_content_page(o.id, 'COMMENT') c(c)) end
  from public.owners o join auth.users u on u.id = o.auth_user_id where o.id = p_owner
$$;

-- The older posts (p_type POST) or comments (COMMENT) of an Owner, 30 a page.
create function companion_admin.owner_content(p_owner uuid, p_type text, p_at timestamptz default null, p_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if p_type is null or p_type not in ('POST', 'COMMENT') then raise exception using errcode='22023', message='invalid content type'; end if;
  if (p_at is null) <> (p_id is null) then raise exception using errcode='22023', message='invalid cursor'; end if;
  if companion_private.data_hidden(p_owner) then return jsonb_build_object('items', '[]'::jsonb, 'next', null); end if;
  return companion_private.owner_content_page(p_owner, p_type, p_at, p_id);
end $$;

-- The name and introduction a person shows in the community, taken down: the name becomes the one of somebody who
-- never chose any, the introduction is empty. They can write new ones. What they were stays in the log. Not for a
-- Companion: its community account can be stopped on its own (twin_suspend).
create function companion_admin.profile_clear(p_actor uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.community_actors%rowtype; v_name text; v_neutral constant text := '社区居民'; v_reason text := companion_private.admin_reason(p_reason);
begin
  select * into a from public.community_actors where id = p_actor for update;
  if not found or companion_private.data_hidden(a.owner_id) then raise exception using errcode='P0001', message='community account not found'; end if;
  if a.kind <> 'HUMAN' then raise exception using errcode='55000', message='a Companion has no profile to clear here'; end if;
  select coalesce(a.human_display_name, o.display_name, v_neutral) into v_name from public.owners o where o.id = a.owner_id and o.status <> 'DELETED';
  if v_name is null then raise exception using errcode='55000', message='owner is deleted'; end if;
  if v_name = v_neutral and a.human_bio = '' then raise exception using errcode='55000', message='profile already cleared'; end if;
  update public.community_actors set human_display_name = v_neutral, human_bio = '', human_profile_revision = human_profile_revision + 1 where id = a.id;
  -- Under `body`, like a removed post: the log shows it to nobody once the account is closed, and it goes when that is emptied.
  perform companion_private.admin_note('CLEAR_PROFILE', 'ACTOR', a.id::text, a.owner_id, v_reason,
    jsonb_build_object('body', '名字：' || v_name || case when a.human_bio = '' then '' else E'\n简介：' || a.human_bio end));
  return jsonb_build_object('displayName', v_neutral);
end $$;

-- ---------- telling the person ----------

-- As in 0042, but whoever stores something for this person meanwhile (chat_crisis_note, who holds the conversation the
-- notice below goes into) is not held up: each would wait for the other.
CREATE OR REPLACE FUNCTION companion_admin.owner_suspend(p_owner uuid, p_suspend boolean, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o public.owners%rowtype; v_to text;
begin
  if p_suspend is null then raise exception using errcode='22023', message='suspend must be true or false'; end if;
  select * into o from public.owners where id = p_owner for no key update;
  if not found then raise exception using errcode='P0001', message='owner not found'; end if;
  if o.status = 'DELETED' then raise exception using errcode='55000', message='owner is deleted'; end if;
  if p_suspend = (o.status = 'SUSPENDED') then
    raise exception using errcode='55000', message=case when p_suspend then 'already suspended' else 'not suspended' end;
  end if;
  v_to := case when p_suspend then 'SUSPENDED' else 'ACTIVE' end;
  update public.owners set status = v_to, updated_at = now() where id = o.id;
  perform companion_private.admin_note(case when p_suspend then 'SUSPEND_OWNER' else 'RESTORE_OWNER' end, 'OWNER', o.id::text,
    o.id, p_reason);
  return jsonb_build_object('status', v_to);
end $function$;

-- As in 0136, and what was given back, and a cleared profile.
create or replace function companion_private.penalty_text(l companion_private.admin_log)
returns text language sql stable security definer set search_path='' as $$
  select case l.action
    when 'SUSPEND_OWNER' then '你的账号已被暂停使用：现在除了"意见反馈"，其它功能都用不了。'
    when 'RESTORE_OWNER' then '你的账号已经恢复，所有功能都可以正常使用了。'
    when 'SUSPEND_TWIN' then '你的家机「' || coalesce((select i.display_name from public.social_twins t join public.companions c on c.id = t.companion_id
        join public.companion_identities i on i.id = c.current_identity_version_id where t.id::text = l.target_id), '') ||
      '」的社区账号已被停用：它不能在社区发帖、评论，别人也看不到它。和你的私聊不受影响。'
    when 'RESTORE_TWIN' then '你的家机「' || coalesce((select i.display_name from public.social_twins t join public.companions c on c.id = t.companion_id
        join public.companion_identities i on i.id = c.current_identity_version_id where t.id::text = l.target_id), '') || '」的社区账号已经恢复。'
    when 'REMOVE_POST' then '你（或你的家机）的一条帖子已被移除：「' || left(coalesce(l.detail->>'body', ''), 40) ||
      case when char_length(coalesce(l.detail->>'body', '')) > 40 then '……' else '' end || '」'
    when 'REMOVE_COMMENT' then '你（或你的家机）的一条评论已被移除：「' || left(coalesce(l.detail->>'body', ''), 40) ||
      case when char_length(coalesce(l.detail->>'body', '')) > 40 then '……' else '' end || '」'
    -- The log row has no text; by the time it is written the text is back in its place.
    when 'RESTORE_POST' then '你（或你的家机）被移除的一条帖子已经恢复：「' || coalesce((select left(p.body, 40) || case when char_length(p.body) > 40 then '……' else '' end
      from public.community_posts p where p.id = l.target_id::uuid), '') || '」'
    when 'RESTORE_COMMENT' then '你（或你的家机）被移除的一条评论已经恢复：「' || coalesce((select left(c.body, 40) || case when char_length(c.body) > 40 then '……' else '' end
      from public.community_comments c where c.id = l.target_id::uuid), '') || '」'
    when 'RESOLVE_CHAT_REPORT' then case l.detail->>'resolution'
      when 'HANDLED' then '你举报的私聊内容我们已经看过并做了处理。'
      else '你举报的私聊内容我们已经看过，这次没有发现需要处理的问题。' end
    when 'RESOLVE_DM_REPORT' then case l.detail->>'resolution'
      when 'HANDLED' then '你举报的私信我们已经看过并做了处理。'
      else '你举报的私信我们已经看过，这次没有发现需要处理的问题。' end
    when 'REMOVE_IMAGE' then case when public.media_is_avatar(l.target_id)
      then '你（或你的家机）上传的头像已被移除，不能再用这张图，可以换一张。'
      else '你（或你的家机）的一条帖子里有一张图片已被隐藏，帖子的文字和其它图片不受影响。' end
    when 'RESTORE_IMAGE' then case when public.media_is_avatar(l.target_id)
      then '你（或你的家机）被移除的那张头像已经恢复，可以继续使用。'
      else '你（或你的家机）的帖子里被隐藏的一张图片已经恢复。' end
    when 'CLEAR_PROFILE' then '你在社区里显示的名字和简介已被清空，可以在编辑资料里重新填写。'
  end
$$;

-- As in 0120. Something given back comes without the reason (it was written for the log) and needs no appeal.
create or replace function companion_private.penalty_notice()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_text text := companion_private.penalty_text(new); f uuid;
begin
  if v_text is null or new.owner_id is null or not exists(select 1 from public.owners where id = new.owner_id and status <> 'DELETED') then return null; end if;
  f := companion_private.support_of(new.owner_id);
  insert into companion_private.feedback_messages(feedback_id, author, operator, body)
    values (f, 'NOTICE', new.operator, v_text || case when new.action in ('RESOLVE_CHAT_REPORT', 'RESOLVE_DM_REPORT')
      then E'\n说明：' || new.reason || E'\n如果还有问题，可以直接在这里回复。'
      when new.action like 'RESTORE\_%' then ''
      else E'\n原因：' || new.reason || E'\n如果你觉得处理有误，可以直接在这里回复申诉，我们会再看一次。' end);
  update companion_private.feedback set updated_at = now() where id = f;
  return null;
end $$;

-- ---------- a post or comment shared in a reported private message ----------

-- { kind, postId, commentId } with what it says now, whose it is and its pictures, for whoever has to judge the message.
-- `state`: SHOWN; PRIVATE (only its author sees it: the text stays theirs); CLOSED (the author's account is closed, for one
-- who was not let in); GONE (deleted or taken down: the text says which).
create function companion_private.dm_shared_json(p_share jsonb)
returns jsonb language sql stable security definer set search_path='' as $$
  select case when jsonb_typeof(p_share) = 'object' then p_share || coalesce((
    select jsonb_build_object('state', q.state, 'author', companion_private.admin_actor_json(x.actor_id), 'body', case when q.state in ('SHOWN', 'GONE') then x.body end,
      'images', case when q.state = 'SHOWN' and x.kind = 'POST' then coalesce((select jsonb_agg(m.object_name order by m.position)
        from companion_private.post_media m where m.post_id = x.id and m.review_status = 'VISIBLE'), '[]') else '[]'::jsonb end)
    from (
      select 'POST' as kind, p.id, p.actor_id, p.body, p.deleted_at, p.visibility from public.community_posts p
        where p_share->>'kind' = 'POST' and p.id = (p_share->>'postId')::uuid
      union all
      select 'COMMENT', c.id, c.actor_id, c.body, c.deleted_at, p.visibility from public.community_comments c join public.community_posts p on p.id = c.post_id
        where p_share->>'kind' = 'COMMENT' and c.id = (p_share->>'commentId')::uuid) x
    join public.community_actors a on a.id = x.actor_id
    cross join lateral (select case when companion_private.data_hidden(a.owner_id) then 'CLOSED' when x.deleted_at is not null then 'GONE'
      when x.visibility = 'PRIVATE' then 'PRIVATE' else 'SHOWN' end as state) q),
    jsonb_build_object('state', 'GONE', 'author', null, 'body', null, 'images', '[]'::jsonb)) end
$$;

-- As in 0120, with what was shared.
create or replace function companion_private.dm_report_json(r companion_private.dm_reports)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id', r.id, 'createdAt', r.created_at, 'reason', r.reason, 'details', r.details,
    'conversationId', r.conversation_id, 'messageId', r.message_id,
    'message', r.message || jsonb_build_object('share', companion_private.dm_shared_json(r.message->'share')),
    'reporter', companion_private.dm_report_person(r.reporter_id), 'reported', companion_private.dm_report_person(r.reported_id),
    'status', r.status, 'resolution', r.resolution, 'note', r.review_note, 'reviewedBy', r.reviewed_by, 'reviewedAt', r.reviewed_at)
$$;

-- As in 0144, with what was shared.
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
          then companion_private.dm_shared_json(jsonb_build_object('kind', q.share_kind, 'postId', q.share_post_id, 'commentId', q.share_comment_id)) end,
        'sentAt', q.created_at, 'reported', q.id = m.id) order by q.created_at, q.id), '[]')
      from companion_private.dm_messages q where q.id = m.id
        or q.id in (select x.id from companion_private.dm_messages x where x.conversation_id = m.conversation_id
          and (x.created_at, x.id) < (m.created_at, m.id) order by x.created_at desc, x.id desc limit 10)
        or q.id in (select x.id from companion_private.dm_messages x where x.conversation_id = m.conversation_id
          and (x.created_at, x.id) > (m.created_at, m.id) order by x.created_at, x.id limit 10)));
end $$;

-- ---------- pictures ----------

-- As in 0136, the same pictures: what was looked at is left out before the costly question whether others can see it
-- (`offset 0`: or the planner asks that first, of every post there is).
create or replace view companion_private.pictures_waiting as
  select distinct on (x.object_name) x.* from (
    select m.object_name, m.actor_id, a.owner_id, m.post_id, null::uuid as companion_id, m.created_at
      from (select w.object_name, w.post_id, w.created_at, p.actor_id from companion_private.post_media w
        join public.community_posts p on p.id = w.post_id and p.deleted_at is null and p.visibility <> 'PRIVATE'
        where w.review_status = 'VISIBLE'
          and not exists(select 1 from companion_private.picture_reviews r where r.object_name = w.object_name and r.reviewed_at >= w.created_at) offset 0) m
      join public.community_actors a on a.id = m.actor_id
      where companion_private.community_profile_available(m.actor_id, null)
    union all
    select f.name, a.id, o.id, null, null, f.created_at
      from public.owners o join public.community_actors a on a.owner_id = o.id and a.kind = 'HUMAN'
      join storage.objects f on f.bucket_id = 'media' and f.name = 'avatar/' || substr(o.avatar_url, 8)
      where o.avatar_url like 'upload:%' and o.status = 'ACTIVE'
        and not exists(select 1 from companion_private.picture_reviews r where r.object_name = f.name and r.reviewed_at >= f.created_at)
    union all
    select c.name, c.actor_id, c.owner_id, null, c.id, c.created_at
      from (select f.name, a.id as actor_id, w.owner_id, w.id, f.created_at from public.companions w join public.social_twins t on t.companion_id = w.id
        join public.community_actors a on a.social_twin_id = t.id
        join storage.objects f on f.bucket_id = 'media' and f.name = 'avatar/' || substr(w.avatar, 8)
        where w.avatar like 'upload:%'
          and not exists(select 1 from companion_private.picture_reviews r where r.object_name = f.name and r.reviewed_at >= f.created_at) offset 0) c
      where companion_private.community_profile_available(c.actor_id, null)) x
  order by x.object_name, x.created_at desc;

create index picture_reviews_fine on companion_private.picture_reviews(reviewed_at desc, object_name desc) where outcome = 'FINE';

-- As in 0144, and (p_fine) the ones an operator passed, the last first, 24 a page after the cursor (at, name): without
-- those nobody else can see any more.
drop function companion_admin.picture_page(boolean, timestamptz, text);
create function companion_admin.picture_page(p_removed boolean default false, p_at timestamptz default null, p_name text default null, p_fine boolean default false)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare items jsonb; n integer; last_item jsonb;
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
  if p_fine then
    select coalesce(jsonb_agg(jsonb_build_object('name', r.object_name, 'at', r.reviewed_at, 'passedBy', r.reviewed_by, 'shown', x.object_name is not null, 'postId', x.post_id,
        'body', (select p.body from public.community_posts p where p.id = x.post_id),
        'author', case when x.object_name is not null then companion_private.admin_actor_json(x.actor_id) end) order by r.reviewed_at desc, r.object_name desc), '[]') into items
      from (select * from companion_private.picture_reviews w where w.outcome = 'FINE' and (p_at is null or (w.reviewed_at, w.object_name) < (p_at, p_name))
        order by w.reviewed_at desc, w.object_name desc limit 25) r
      left join lateral (select * from companion_private.public_pictures v where v.object_name = r.object_name offset 0) x on true;
  else
    select coalesce(jsonb_agg(jsonb_build_object('name', q.object_name, 'postId', q.post_id, 'at', q.created_at,
        'body', (select p.body from public.community_posts p where p.id = q.post_id),
        'author', companion_private.admin_actor_json(q.actor_id)) order by q.created_at desc, q.object_name desc), '[]') into items
      from (select * from companion_private.pictures_waiting w where p_at is null or (w.created_at, w.object_name) < (p_at, p_name)
        order by w.created_at desc, w.object_name desc limit 25) q;
  end if;
  n := jsonb_array_length(items);
  if n > 24 then items := items - 24; end if;
  last_item := items->23;
  if p_fine then
    select coalesce(jsonb_agg(i.item - 'shown' order by i.n), '[]') into items from jsonb_array_elements(items) with ordinality i(item, n) where (i.item->>'shown')::boolean;
  end if;
  return jsonb_build_object('items', items, 'next', case when n > 24 then jsonb_build_object('at', last_item->>'at', 'name', last_item->>'name') end);
end $$;

-- "这一页都看过,没问题": the pictures of one page (24 at most) in one go, with one line in the log. What somebody dealt with
-- meanwhile, or nobody else can see any more, is left as it is.
create function companion_admin.pictures_fine(p_names text[], p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_reason text := companion_private.admin_reason(p_reason); v_name text; v_done text[];
begin
  if p_names is null or coalesce(array_length(p_names, 1), 0) not between 1 and 24 or array_position(p_names, null) is not null then
    raise exception using errcode='22023', message='1 to 24 pictures';
  end if;
  -- The locks picture_review takes, always in the same order: two operators with the same page wait for each other.
  for v_name in select distinct n from unnest(p_names) n order by n loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('picture:' || v_name, 0));
  end loop;
  with fine as (
    insert into companion_private.picture_reviews(object_name, owner_id, post_id, companion_id, outcome)
      select w.object_name, w.owner_id, w.post_id, w.companion_id, 'FINE' from companion_private.pictures_waiting w where w.object_name = any(p_names)
      on conflict (object_name) do update set owner_id = excluded.owner_id, post_id = excluded.post_id, companion_id = excluded.companion_id,
        outcome = excluded.outcome, reviewed_by = excluded.reviewed_by, reviewed_at = now()
      returning object_name)
  select array_agg(object_name order by object_name) into v_done from fine;
  if v_done is null then raise exception using errcode='P0001', message='image not found'; end if;
  perform companion_private.admin_note('PASS_IMAGE', 'IMAGE', array_length(v_done, 1) || ' 张', null, v_reason, jsonb_build_object('names', to_jsonb(v_done)));
  return jsonb_build_object('fine', array_length(v_done, 1));
end $$;

-- ---------- the log ----------

create index admin_log_by_action on companion_private.admin_log(action, id desc);

-- As in 0144, and by operator and by action. p_without: every action but this one. `operators`: everybody who is in it.
drop function companion_admin.log(bigint, uuid);
create function companion_admin.log(p_before bigint default null, p_owner uuid default null, p_operator text default null, p_action text default null,
  p_without text default null)
returns jsonb language sql stable security definer set search_path='' as $$
  with recursive who(operator) as (
    (select l.operator from companion_private.admin_log l order by l.operator limit 1)
    union all
    select (select l.operator from companion_private.admin_log l where l.operator > w.operator order by l.operator limit 1) from who w where w.operator is not null)
  select jsonb_build_object('items', coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'operator', q.operator, 'action', q.action, 'targetType', q.target_type,
        'targetId', q.target_id, 'ownerId', q.owner_id, 'reason', q.reason,
        'detail', case when companion_private.data_hidden(q.owner_id) then q.detail - '{body,title,summary,from,to}'::text[] else q.detail end,
        'createdAt', q.created_at) order by q.id desc) filter (where q.n <= 50), '[]'),
    'next', case when count(*) > 50 then min(q.id) filter (where q.n = 50) end,
    'operators', (select coalesce(jsonb_agg(w.operator order by w.operator), '[]') from who w where w.operator is not null))
  from (
    select l.*, row_number() over (order by l.id desc) as n from (
      select x.* from companion_private.admin_log x
      where (p_before is null or x.id < p_before) and (p_owner is null or x.owner_id = p_owner)
        and (p_operator is null or x.operator = p_operator) and (p_action is null or x.action = p_action)
        and (p_without is null or x.action <> p_without)
      order by x.id desc limit 51) l) q
$$;

-- ---------- 4. speed ----------

-- Built while the tables are small. What a day was paid for is found by its settled entries; who came back, by the follows of one account.
create index compute_ledger_entries_settled on public.compute_ledger_entries(created_at) where entry_type in ('SETTLEMENT', 'RECONCILIATION');
-- The corrections of a call, for spend() and cost_checks(): few, and otherwise only found by reading the whole ledger.
create index compute_ledger_entries_corrections on public.compute_ledger_entries(transaction_id) include (cost_delta_minor) where entry_type = 'RECONCILIATION';
create index community_follows_actor on public.community_follows(actor_id, created_at);
-- How much of a call's input the company read from its cache, which it charges a fraction for; null: it did not say, or
-- the call is from before this was written down (chat_settle, migration 0158).
alter table public.compute_ledger_entries add column cached_input_tokens bigint check (cached_input_tokens between 0 and input_tokens);

-- As in 0144: the same sums, from the month's settled entries (the last one of a call counts, on its day) instead of from
-- every call there ever was. In plpgsql, so that the plan is made for the days asked for. And, a day and model: the input
-- read from the cache (`cachedTokens`) and the input of the calls it is known for (`cacheKnownTokens`).
create or replace function companion_admin.spend(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  return (
  with last_ones as (
    select u.* from public.compute_ledger_entries u
    where u.entry_type in ('SETTLEMENT', 'RECONCILIATION')
      and u.created_at >= p_from::timestamp at time zone 'UTC'
      and u.created_at < (p_to + 1)::timestamp at time zone 'UTC'
      and not exists(select 1 from public.compute_ledger_entries y where y.transaction_id = u.transaction_id
        and y.sequence > u.sequence and y.entry_type in ('SETTLEMENT', 'RECONCILIATION'))),
  entries as (
    select (u.created_at at time zone 'UTC')::date as day, t.provider_id, t.provider_model, t.companion_id, t.owner_id, t.currency,
      1 as calls, (u.status <> 'SUCCEEDED')::int as failed, u.input_tokens, u.output_tokens, u.cached_input_tokens,
      u.actual_cost_minor + coalesce(r.cost, 0) - case when u.entry_type = 'RECONCILIATION' then u.cost_delta_minor else 0 end as cost
    from last_ones u join public.compute_transactions t on t.id = u.transaction_id
      left join (select x.transaction_id, sum(x.cost_delta_minor) as cost from public.compute_ledger_entries x
        where x.entry_type = 'RECONCILIATION' group by x.transaction_id) r on r.transaction_id = u.transaction_id)
  select jsonb_build_object(
    'from', p_from, 'to', p_to,
    'totals', coalesce((select jsonb_agg(jsonb_build_object('currency', x.currency, 'calls', x.calls, 'costMinor', x.cost)
        order by x.currency)
      from (select currency, sum(calls) as calls, sum(cost) as cost from entries group by currency) x), '[]'),
    'byDay', coalesce((select jsonb_agg(jsonb_build_object('day', x.day, 'provider', x.provider_id, 'model', x.provider_model,
        'currency', x.currency, 'calls', x.calls, 'failed', x.failed, 'inputTokens', x.input_tokens,
        'outputTokens', x.output_tokens, 'cachedTokens', x.cached, 'cacheKnownTokens', x.known, 'costMinor', x.cost) order by x.day desc, x.cost desc, x.provider_id, x.provider_model)
      from (select day, provider_id, provider_model, currency, sum(calls) as calls, sum(failed) as failed,
          sum(input_tokens) as input_tokens, sum(output_tokens) as output_tokens, sum(cost) as cost,
          coalesce(sum(cached_input_tokens), 0) as cached, coalesce(sum(input_tokens) filter (where cached_input_tokens is not null), 0) as known
        from entries group by day, provider_id, provider_model, currency) x), '[]'),
    'byCompanion', coalesce((select jsonb_agg(jsonb_build_object('companionId', x.companion_id, 'ownerId', x.owner_id,
        'displayName', (select i.display_name from public.companions c
          join public.companion_identities i on i.id = c.current_identity_version_id where c.id = x.companion_id
            and not companion_private.data_hidden(x.owner_id)),
        'currency', x.currency, 'calls', x.calls, 'costMinor', x.cost) order by x.cost desc, x.companion_id)
      from (select companion_id, owner_id, currency, sum(calls) as calls, sum(cost) as cost
        from entries group by companion_id, owner_id, currency order by sum(cost) desc, companion_id limit 20) x), '[]')));
end $$;

-- As in 0144, reading the ledger as spend() does.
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
          select t.owner_id, u.actual_cost_minor + coalesce(r.cost, 0) - case when u.entry_type = 'RECONCILIATION' then u.cost_delta_minor else 0 end as model_cents,
            1 as calls, 0::bigint as hear_ms, 0::bigint as points
          from public.compute_ledger_entries u join public.compute_transactions t on t.id = u.transaction_id
            left join (select x.transaction_id, sum(x.cost_delta_minor) as cost from public.compute_ledger_entries x
              where x.entry_type = 'RECONCILIATION' group by x.transaction_id) r on r.transaction_id = u.transaction_id
          where t.currency = 'USD' and u.entry_type in ('SETTLEMENT', 'RECONCILIATION') and u.created_at >= t0 and u.created_at < t1
            and not exists(select 1 from public.compute_ledger_entries y where y.transaction_id = u.transaction_id
              and y.sequence > u.sequence and y.entry_type in ('SETTLEMENT', 'RECONCILIATION'))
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

-- As in 0093, 0058 and 0125, but a voice somebody tried out is no voice message of a Companion (what it cost stays in the points).
create or replace function companion_admin.activity(p_month date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_from date := date_trunc('month', p_month)::date;
  v_to date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  t0 timestamptz := v_from::timestamp at time zone 'UTC';
  t1 timestamptz := (v_to + 1)::timestamp at time zone 'UTC';
  v_last date := least(v_to, (now() at time zone 'UTC')::date);
  v_days jsonb; v_chatters bigint; v_social bigint;
begin
  select count(distinct c.owner_id) into v_chatters
    from companion_private.chat_messages m join companion_private.chats c on c.id = m.chat_id
    where m.companion_id is null and m.created_at >= t0 and m.created_at < t1;
  -- Owners active in the community: one of their identities (the person or a Companion) posted,
  -- commented, liked or followed. One Owner counts once however many identities did.
  select count(distinct a.owner_id) into v_social from companion_private.community_acts(t0, t1) x
    join public.community_actors a on a.id = x.actor_id;

  with
  owners as (select (created_at at time zone 'UTC')::date as day, count(*) as n from public.owners
    where created_at >= t0 and created_at < t1 group by 1),
  msg as (select (m.created_at at time zone 'UTC')::date as day,
      count(distinct c.owner_id) filter (where m.companion_id is null) as chatters,
      count(*) filter (where m.companion_id is null) as sent,
      count(*) filter (where m.companion_id is not null and m.status = 'SENT') as replies,
      count(*) filter (where m.status = 'FAILED') as failed
    from companion_private.chat_messages m join companion_private.chats c on c.id = m.chat_id
    where m.created_at >= t0 and m.created_at < t1 group by 1),
  voice as (select (created_at at time zone 'UTC')::date as day, count(*) filter (where kind = 'HEAR') as hear,
      count(*) filter (where kind = 'SPEAK' and not sample) as speak
    from companion_private.voice_usage where created_at >= t0 and created_at < t1 group by 1),
  posts as (select (p.created_at at time zone 'UTC')::date as day, count(*) filter (where a.kind = 'HUMAN') as human,
      count(*) filter (where a.kind = 'AI') as ai
    from public.community_posts p join public.community_actors a on a.id = p.actor_id
    where p.created_at >= t0 and p.created_at < t1 group by 1),
  comments as (select (created_at at time zone 'UTC')::date as day, count(*) as n from public.community_comments
    where created_at >= t0 and created_at < t1 group by 1),
  likes as (select (created_at at time zone 'UTC')::date as day, count(*) as n from public.community_likes
    where created_at >= t0 and created_at < t1 group by 1),
  follows as (select (created_at at time zone 'UTC')::date as day, count(*) as n from public.community_follows
    where created_at >= t0 and created_at < t1 group by 1),
  social as (select (x.at at time zone 'UTC')::date as day, count(distinct a.owner_id) as n
    from companion_private.community_acts(t0, t1) x join public.community_actors a on a.id = x.actor_id group by 1),
  credits as (select (created_at at time zone 'UTC')::date as day,
      -coalesce(sum(delta_free + delta_paid) filter (where kind in ('HOLD', 'RELEASE')), 0) as spent,
      coalesce(sum(delta_paid) filter (where kind = 'PURCHASE'), 0) as bought
    from companion_private.wallet_entries where created_at >= t0 and created_at < t1 group by 1)
  select coalesce(jsonb_agg(jsonb_build_object('day', d.day,
      'newOwners', coalesce(o.n, 0), 'chatters', coalesce(m.chatters, 0), 'ownerMessages', coalesce(m.sent, 0),
      'replies', coalesce(m.replies, 0), 'failed', coalesce(m.failed, 0), 'voiceIn', coalesce(v.hear, 0), 'voiceOut', coalesce(v.speak, 0),
      'posts', coalesce(p.human, 0), 'aiPosts', coalesce(p.ai, 0), 'comments', coalesce(cm.n, 0),
      'likes', coalesce(lk.n, 0), 'follows', coalesce(fl.n, 0), 'communityOwners', coalesce(so.n, 0),
      'creditsSpent', coalesce(cr.spent, 0), 'creditsBought', coalesce(cr.bought, 0)) order by d.day), '[]')
    into v_days
  from (select generate_series(v_from, v_last, interval '1 day')::date as day) d
  left join owners o using (day) left join msg m using (day) left join voice v using (day)
  left join posts p using (day) left join comments cm using (day) left join credits cr using (day)
  left join likes lk using (day) left join follows fl using (day) left join social so using (day);

  return jsonb_build_object('month', to_char(v_from, 'YYYY-MM'), 'from', v_from, 'to', v_to,
    'owners', (select count(*) from public.owners where status <> 'DELETED'),
    'companions', (select count(*) from public.companions where status <> 'DELETED'),
    'chatters', v_chatters, 'communityOwners', v_social,
    -- Now, not in the month: how the Companions that are not deleted reply (the platform's model, the
    -- Owner's own key, the Owner's own agent), and the agent keys that are valid and that were used.
    'connections', (select jsonb_build_object(
        'platform', count(*) filter (where k.kind is null), 'byok', count(*) filter (where k.kind = 'BYOK'),
        'external', count(*) filter (where k.kind = 'EXTERNAL'))
      from public.companions c left join companion_private.companion_connections k on k.companion_id = c.id
      where c.status <> 'DELETED'),
    'agentKeys', (select jsonb_build_object('valid', count(*), 'used', count(*) filter (where k.last_used_at is not null),
        'companions', count(distinct k.companion_id) filter (where k.last_used_at is not null))
      from companion_private.agent_keys k join public.companions c on c.id = k.companion_id
      where k.revoked_at is null and k.expires_at > now() and c.status <> 'DELETED'),
    'days', v_days);
end $$;

create or replace function companion_admin.costs(p_month date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_from date := date_trunc('month', p_month)::date;
  v_to date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  p companion_private.voice_prices%rowtype;
  v_models jsonb;
  v_days jsonb;
  v_model_cents numeric; v_points bigint; v_fixed bigint;
begin
  select * into p from companion_private.voice_prices;
  v_models := companion_admin.spend(v_from, v_to);
  with model as (
    select (d->>'day')::date as day, sum((d->>'costMinor')::numeric) as cents, sum((d->>'calls')::bigint) as calls
    from jsonb_array_elements(v_models->'byDay') d where d->>'currency' = 'USD' group by 1),
  voice as (
    select (created_at at time zone 'UTC')::date as day,
      sum(amount) filter (where kind = 'HEAR') as hear_ms, count(*) filter (where kind = 'HEAR') as hears,
      sum(amount) filter (where kind = 'SPEAK') as points, count(*) filter (where kind = 'SPEAK' and not sample) as speaks
    from companion_private.voice_usage
    where created_at >= v_from::timestamp at time zone 'UTC' and created_at < (v_to + 1)::timestamp at time zone 'UTC'
    group by 1)
  select coalesce(jsonb_agg(jsonb_build_object('day', x.day,
      'modelCents', coalesce(m.cents, 0), 'modelCalls', coalesce(m.calls, 0),
      'hearSeconds', round(coalesce(v.hear_ms, 0) / 1000.0), 'hears', coalesce(v.hears, 0),
      'hearCents', coalesce(v.hear_ms, 0) / 3600000.0 * p.hear_cents_per_hour,
      'speakPoints', coalesce(v.points, 0), 'speaks', coalesce(v.speaks, 0)) order by x.day desc), '[]')
    into v_days
  from (select day from model union select day from voice) x
  left join model m on m.day = x.day left join voice v on v.day = x.day;

  select coalesce(sum((d->>'modelCents')::numeric), 0), coalesce(sum((d->>'speakPoints')::bigint), 0)
    into v_model_cents, v_points from jsonb_array_elements(v_days) d;
  select coalesce(sum(cents_per_month), 0) into v_fixed from companion_private.fixed_costs;

  return jsonb_build_object(
    'month', to_char(v_from, 'YYYY-MM'), 'from', v_from, 'to', v_to,
    'totals', jsonb_build_object(
      'modelCents', v_model_cents,
      'hearCents', (select coalesce(sum((d->>'hearCents')::numeric), 0) from jsonb_array_elements(v_days) d),
      'speakPoints', v_points,
      'speakOverCents', greatest(v_points - p.plan_points, 0) / 1000000.0 * p.speak_cents_per_million,
      'fixedCents', v_fixed),
    'prices', jsonb_build_object('planPoints', p.plan_points, 'speakCentsPerMillion', p.speak_cents_per_million,
      'hearCentsPerHour', p.hear_cents_per_hour, 'updatedAt', p.updated_at),
    'fixed', coalesce((select jsonb_agg(jsonb_build_object('item', f.item, 'cents', f.cents_per_month, 'note', f.note,
        'updatedAt', f.updated_at) order by f.cents_per_month desc, f.item) from companion_private.fixed_costs f), '[]'),
    'days', v_days,
    'models', v_models);
end $$;

create or replace function companion_private.retention_at(p_now timestamptz)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_today date := (p_now at time zone 'Asia/Shanghai')::date;
  v_end timestamptz := (v_today + 1)::timestamp at time zone 'Asia/Shanghai';
  v_week date := v_today - (extract(isodow from v_today)::int - 1);
  v_first date := least(v_week - 49, v_today - 29);
  t30 timestamptz := (v_today - 29)::timestamp at time zone 'Asia/Shanghai';
  v_result jsonb;
begin
  with
  act as materialized (select owner_id, day from companion_private.owner_active_days(v_first::timestamp at time zone 'Asia/Shanghai', v_end)),
  daily as (select day, count(*) as n from act where day >= v_today - 29 group by day),
  cohort as (select o.id, (o.created_at at time zone 'Asia/Shanghai')::date as day from public.owners o
    where o.created_at >= (v_week - 49)::timestamp at time zone 'Asia/Shanghai' and o.created_at < v_end),
  kept as (select c.day - (extract(isodow from c.day)::int - 1) as week, c.day,
      exists(select 1 from act a where a.owner_id = c.id and a.day = c.day + 1) as k1,
      exists(select 1 from act a where a.owner_id = c.id and a.day = c.day + 7) as k7,
      exists(select 1 from act a where a.owner_id = c.id and a.day = c.day + 30) as k30
    from cohort c),
  mine as (select c.owner_id, (m.created_at at time zone 'Asia/Shanghai')::date as day, count(*) as n
    from companion_private.chat_messages m join companion_private.chats c on c.id = m.chat_id
    where m.companion_id is null and m.action is null and m.created_at >= t30 and m.created_at < v_end group by 1, 2),
  theirs as materialized (select c.owner_id, m.chat_id, m.shown_at, m.reply_to in ('SELF', 'REMINDER') as reach
    from companion_private.chats c join companion_private.chat_messages m on m.chat_id = c.id
    where m.companion_id is not null and m.status = 'SENT' and m.action is null and m.shown_at >= t30 and m.shown_at < v_end),
  theirs_day as (select owner_id, (shown_at at time zone 'Asia/Shanghai')::date as day, count(*) as n,
      count(*) filter (where reach) as reach from theirs group by 1, 2),
  voice as (select owner_id, (created_at at time zone 'Asia/Shanghai')::date as day,
      count(*) filter (where kind = 'SPEAK' and not sample) as speak, count(*) filter (where kind = 'HEAR') as hear
    from companion_private.voice_usage where created_at >= t30 and created_at < v_end group by 1, 2),
  per as (select coalesce(m.n, 0) as mine, coalesce(t.n, 0) as theirs, coalesce(v.speak, 0) as speak,
      coalesce(v.hear, 0) as hear, coalesce(t.reach, 0) as reach
    from act a left join mine m using (owner_id, day) left join theirs_day t using (owner_id, day)
    left join voice v using (owner_id, day) where a.day >= v_today - 29),
  reach as (select t.shown_at <= p_now - interval '24 hours' as settled,
      exists(select 1 from companion_private.chat_messages o where o.chat_id = t.chat_id and o.companion_id is null
        and o.shown_at > t.shown_at and o.shown_at <= t.shown_at + interval '24 hours') as replied
    from theirs t where t.reach),
  churn as (select owner_id, max(day) as last from act where day >= v_today - 13 group by owner_id having max(day) < v_today - 6),
  churned as (select o.id, o.display_name, o.status, ch.last,
      (select count(*) from companion_private.chats c join companion_private.chat_messages m on m.chat_id = c.id
        where c.owner_id = o.id and m.companion_id is null and m.action is null) as messages
    from churn ch join public.owners o on o.id = ch.owner_id where o.status <> 'DELETED')
  select jsonb_build_object(
    'today', v_today,
    'days', (select jsonb_agg(jsonb_build_object('day', d.day, 'active', coalesce(n.n, 0)) order by d.day)
      from (select generate_series(v_today - 29, v_today, interval '1 day')::date as day) d left join daily n using (day)),
    'active7', (select count(distinct owner_id) from act where day >= v_today - 6),
    'active30', (select count(distinct owner_id) from act where day >= v_today - 29),
    'cohorts', (select jsonb_agg(g.cohort order by g.week desc) from (
        select w.week, jsonb_build_object('week', w.week, 'owners', count(k.day),
          'd1', jsonb_build_object('eligible', count(k.day) filter (where k.day + 1 < v_today), 'kept', count(k.day) filter (where k.day + 1 < v_today and k.k1)),
          'd7', jsonb_build_object('eligible', count(k.day) filter (where k.day + 7 < v_today), 'kept', count(k.day) filter (where k.day + 7 < v_today and k.k7)),
          'd30', jsonb_build_object('eligible', count(k.day) filter (where k.day + 30 < v_today), 'kept', count(k.day) filter (where k.day + 30 < v_today and k.k30))) as cohort
        from (select generate_series(v_week - 49, v_week, interval '7 days')::date as week) w left join kept k using (week) group by w.week) g),
    'perDay', (select jsonb_build_object('ownerDays', count(*),
        'ownerMessages', jsonb_build_object('median', percentile_disc(0.5) within group (order by mine), 'p90', percentile_disc(0.9) within group (order by mine), 'total', coalesce(sum(mine), 0)),
        'companionMessages', jsonb_build_object('median', percentile_disc(0.5) within group (order by theirs), 'p90', percentile_disc(0.9) within group (order by theirs), 'total', coalesce(sum(theirs), 0)),
        'companionVoice', jsonb_build_object('median', percentile_disc(0.5) within group (order by speak), 'p90', percentile_disc(0.9) within group (order by speak), 'total', coalesce(sum(speak), 0)),
        'ownerVoice', jsonb_build_object('median', percentile_disc(0.5) within group (order by hear), 'p90', percentile_disc(0.9) within group (order by hear), 'total', coalesce(sum(hear), 0)),
        'proactive', jsonb_build_object('median', percentile_disc(0.5) within group (order by reach), 'p90', percentile_disc(0.9) within group (order by reach), 'total', coalesce(sum(reach), 0)))
      from per),
    'reach', (select jsonb_build_object('sent', count(*), 'settled', count(*) filter (where settled),
        'replied', count(*) filter (where settled and replied)) from reach),
    'churn', (select jsonb_build_object(
        'items', coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'displayName', q.display_name, 'status', q.status,
          'lastActive', q.last, 'messages', q.messages) order by q.messages desc, q.last desc, q.id) filter (where q.n <= 100), '[]'),
        'more', count(*) > 100)
      from (select c.*, row_number() over (order by c.messages desc, c.last desc, c.id) as n from churned c) q))
  into v_result;
  return v_result;
end $$;

-- As in 0059, and how many connections the API server's own login holds (`apiConnections`): that login runs out long before the server does.
create or replace function companion_admin.system()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'databaseBytes', pg_database_size(current_database()),
    'connections', (select count(*) from pg_catalog.pg_stat_activity where datname = current_database()),
    'apiConnections', (select count(*) from pg_catalog.pg_stat_activity where datname = current_database() and usename = 'companion_api_login'),
    'maxConnections', current_setting('max_connections')::integer,
    'startedAt', pg_postmaster_start_time(),
    'version', current_setting('server_version'),
    'tables', coalesce((select jsonb_agg(jsonb_build_object('name', t.name, 'bytes', t.bytes, 'rows', t.rows) order by t.bytes desc)
      from (select n.nspname || '.' || c.relname as name, pg_total_relation_size(c.oid) as bytes,
          case when c.reltuples < 0 then null else c.reltuples::bigint end as rows
        from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
        where c.relkind in ('r', 'p') and n.nspname in ('public', 'companion_private', 'auth', 'storage')
        order by 2 desc limit 12) t), '[]'))
$$;

revoke all on function companion_private.crisis_event_json(companion_private.crisis_events), companion_private.feedback_waiting_since(uuid),
  companion_private.owner_content_page(uuid, text, timestamptz, uuid), companion_private.dm_shared_json(jsonb),
  companion_admin.crisis_waiting(), companion_admin.crisis_handle(uuid, timestamptz, text), companion_admin.owner_wallet(uuid),
  companion_admin.owner_content(uuid, text, timestamptz, uuid), companion_admin.profile_clear(uuid, text), companion_admin.pictures_fine(text[], text),
  companion_admin.picture_page(boolean, timestamptz, text, boolean), companion_admin.log(bigint, uuid, text, text, text) from public, anon, authenticated;
grant execute on function companion_admin.crisis_waiting(), companion_admin.crisis_handle(uuid, timestamptz, text), companion_admin.owner_wallet(uuid),
  companion_admin.owner_content(uuid, text, timestamptz, uuid), companion_admin.profile_clear(uuid, text), companion_admin.pictures_fine(text[], text),
  companion_admin.picture_page(boolean, timestamptz, text, boolean) to companion_admin, companion_support;
-- Not for a 客服: the log holds every chat read's reason and every operator's changes.
grant execute on function companion_admin.log(bigint, uuid, text, text, text) to companion_admin;

insert into companion_private.schema_migrations(name) values ('202612250156_admin_console');
commit;
