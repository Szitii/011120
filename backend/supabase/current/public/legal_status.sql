CREATE OR REPLACE FUNCTION public.legal_status(p_versions jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select companion_private.legal_json(companion_private.chat_owner(), p_versions)
$function$
;
-- called by: companion_api
