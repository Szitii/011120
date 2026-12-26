CREATE OR REPLACE FUNCTION companion_admin.crisis_waiting()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;
-- called by: companion_admin, companion_support
