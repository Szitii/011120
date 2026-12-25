CREATE OR REPLACE FUNCTION companion_admin.feedback_page(p_status text, p_waiting boolean DEFAULT false, p_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_id uuid DEFAULT NULL::uuid, p_one uuid DEFAULT NULL::uuid)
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
$function$
;
-- called by: companion_admin, companion_support
