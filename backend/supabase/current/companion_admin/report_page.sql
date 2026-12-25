CREATE OR REPLACE FUNCTION companion_admin.report_page(p_status text, p_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_id uuid DEFAULT NULL::uuid, p_one uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with page as (
    select r.id, case when r.status = 'SUBMITTED' then r.created_at else r.reviewed_at end as at,
      row_number() over (order by case when p_status = 'SUBMITTED' then r.created_at end, case when p_status = 'SUBMITTED' then r.id end,
        r.reviewed_at desc, r.id desc) as n
    from companion_private.community_reports r
    where (p_one is not null and r.id = p_one)
      or (p_one is null and r.status = p_status and (p_at is null or case when p_status = 'SUBMITTED'
        then (r.created_at, r.id) > (p_at, p_id) else (r.reviewed_at, r.id) < (p_at, p_id) end))
    order by n limit 51)
  select jsonb_build_object('pending', (select count(*) from companion_private.community_reports where status = 'SUBMITTED'),
    'items', coalesce((select jsonb_agg(companion_private.admin_report_json(r) order by p.n)
      from page p join companion_private.community_reports r on r.id = p.id where p.n <= 50), '[]'),
    'next', (select jsonb_build_object('at', x.at, 'id', x.id) from page x where x.n = 50 and exists(select 1 from page y where y.n = 51)))
$function$
;
-- called by: companion_admin, companion_support
