CREATE OR REPLACE FUNCTION public.chat_get_settings(p_companion uuid)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select companion_private.chat_settings_json(companion_private.chat_settings_for(p_companion))
$function$
;
-- called by: companion_api
