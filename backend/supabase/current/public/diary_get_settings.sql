CREATE OR REPLACE FUNCTION public.diary_get_settings(p_companion uuid)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select companion_private.diary_settings_json(companion_private.diary_settings_for(p_companion))
$function$
;
-- called by: companion_api
