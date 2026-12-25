CREATE OR REPLACE FUNCTION companion_admin.app_errors()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with recent as (select * from companion_private.app_errors where created_at > now() - interval '30 days'),
  grouped as (
    select group_hash, count(*) as reports, count(*) filter (where fatal) as fatal, count(distinct owner_id) as people,
      min(occurred_at) as first_at, max(occurred_at) as last_at,
      array_agg(distinct app_version) filter (where app_version is not null) as versions,
      array_agg(distinct platform) as platforms, array_agg(distinct screen) filter (where screen is not null) as screens
    from recent group by group_hash),
  shown as (select * from grouped order by people desc, reports desc, last_at desc, group_hash limit 100),
  faults as (select source, what, sum(times) as times, min(day) as first_day, max(last_at) as last_at
    from companion_private.server_faults where day >= current_date - 30 group by source, what order by max(last_at) desc, what limit 100)
  select jsonb_build_object(
    'reports', (select count(*) from recent), 'people', (select count(distinct owner_id) from recent), 'kinds', (select count(*) from grouped),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', s.group_hash, 'message', n.message, 'stack', n.stack, 'osVersion', n.os_version,
        'reports', s.reports, 'fatal', s.fatal, 'people', s.people, 'firstAt', s.first_at, 'lastAt', s.last_at,
        'versions', coalesce(to_jsonb(s.versions), '[]'), 'platforms', to_jsonb(s.platforms), 'screens', coalesce(to_jsonb(s.screens), '[]'))
        order by s.people desc, s.reports desc, s.last_at desc, s.group_hash)
      from shown s cross join lateral (select r.message, r.stack, r.os_version from recent r where r.group_hash = s.group_hash
        order by r.occurred_at desc, r.id limit 1) n), '[]'),
    'faults', coalesce((select jsonb_agg(jsonb_build_object('source', f.source, 'what', f.what, 'times', f.times,
        'firstDay', f.first_day, 'lastAt', f.last_at) order by f.last_at desc, f.what) from faults f), '[]'))
$function$
;
-- called by: companion_admin, companion_support
