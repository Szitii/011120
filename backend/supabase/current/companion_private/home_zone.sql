CREATE OR REPLACE FUNCTION companion_private.home_zone(p_companion uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((select time_zone from companion_private.anniversaries where companion_id = p_companion and revision > 1),
    companion_private.companion_zone(p_companion))
$function$
;
-- called by: nobody but other functions
