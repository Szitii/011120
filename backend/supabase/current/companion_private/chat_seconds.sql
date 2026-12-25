CREATE OR REPLACE FUNCTION companion_private.chat_seconds(p_seconds double precision)
 RETURNS interval
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select make_interval(secs => p_seconds * coalesce(nullif(current_setting('companion.chat_pace', true), '')::double precision, 1))
$function$
;
-- called by: nobody but other functions
