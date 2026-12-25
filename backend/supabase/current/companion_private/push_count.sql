CREATE OR REPLACE FUNCTION companion_private.push_count(p_day date, p_platform text, p_stage text, p_result text, p_n integer)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  insert into companion_private.push_results as r (day, platform, stage, result, n)
    values (p_day, p_platform, p_stage, p_result, p_n)
    on conflict (day, platform, stage, result) do update set n = r.n + excluded.n
$function$
;
-- called by: nobody but other functions
