CREATE OR REPLACE FUNCTION public.server_faults_add(p_faults jsonb)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  delete from companion_private.server_faults where day < current_date - 30;
  insert into companion_private.server_faults as f (day, source, what, times, last_at)
    select current_date, x.source, x.what, sum(x.times)::integer, now()
    from jsonb_to_recordset(p_faults) as x(source text, what text, times integer) group by x.source, x.what
  on conflict (day, source, what) do update set times = f.times + excluded.times, last_at = excluded.last_at;
$function$
;
-- called by: companion_api
