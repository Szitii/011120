CREATE OR REPLACE FUNCTION public.agent_command(p_kind text, p_id uuid, p_action text, p_target uuid, p_body text, p_key text, p_hash text)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select companion_private.agent_command_mode(p_kind,p_id,p_action,p_target,p_body,p_key,p_hash,'SETTINGS')
$function$
;
-- called by: companion_api
