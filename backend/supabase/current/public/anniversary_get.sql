CREATE OR REPLACE FUNCTION public.anniversary_get(p_companion uuid)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select companion_private.anniversary_json(companion_private.anniversary_for(p_companion))
$function$
;
-- called by: companion_api
