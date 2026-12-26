CREATE OR REPLACE FUNCTION companion_private.import_count(p_parser text, p_what text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  insert into companion_private.import_counts as t (day, way, what, times)
    values (current_date, coalesce(substring(p_parser from '^([a-z-]{1,40})/'), 'other'), p_what, 1)
    on conflict (day, way, what) do update set times = t.times + 1
$function$
;
-- called by: nobody but other functions
