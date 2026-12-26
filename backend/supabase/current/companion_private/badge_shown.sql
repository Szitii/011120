CREATE OR REPLACE FUNCTION companion_private.badge_shown(p_companion uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((select public from companion_private.badge_walls where companion_id = p_companion), true)
$function$
;
-- called by: nobody but other functions
