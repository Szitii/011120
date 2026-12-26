CREATE OR REPLACE FUNCTION companion_admin.push_results()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'on', companion_private.feature_on('PUSH'),
    'phones', (select count(*) from companion_private.push_devices),
    'waiting', (select count(*) from companion_private.push_tickets),
    'results', (select coalesce(jsonb_agg(jsonb_build_object('platform', q.platform, 'stage', q.stage, 'result', q.result, 'n', q.n)
        order by q.platform, q.stage, q.result), '[]')
      from (select platform, stage, result, sum(n) as n from companion_private.push_results
        where day > (now() at time zone 'UTC')::date - 7 group by 1, 2, 3) q))
$function$
;
-- called by: companion_admin
