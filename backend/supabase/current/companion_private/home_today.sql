CREATE OR REPLACE FUNCTION companion_private.home_today(p_companion uuid)
 RETURNS date
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (now() at time zone companion_private.home_zone(p_companion))::date
$function$
;
-- called by: nobody but other functions
