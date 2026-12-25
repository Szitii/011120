CREATE OR REPLACE FUNCTION companion_admin.import_counts()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('way', x.way, 'what', x.what, 'week', x.week, 'month', x.month) order by x.way, x.what), '[]')
  from (select way, what, coalesce(sum(times) filter (where day > current_date - 7), 0) as week, sum(times) as month
    from companion_private.import_counts where day > current_date - 30 group by way, what) x
$function$
;
-- called by: companion_admin
