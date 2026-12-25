CREATE OR REPLACE FUNCTION public.feedback_send(p_body text, p_app_version text, p_platform text, p_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform public.support_send(p_body, p_app_version, p_platform, p_key);
  return companion_private.feedback_json(companion_private.support_of(companion_private.feedback_owner()));
end $function$
;
-- called by: companion_api
