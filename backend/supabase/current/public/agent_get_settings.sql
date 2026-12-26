CREATE OR REPLACE FUNCTION public.agent_get_settings(p_kind text, p_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select companion_private.agent_settings_json(companion_private.agent_settings_for(p_kind, p_id))
$function$
;
-- called by: companion_api
