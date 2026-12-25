CREATE OR REPLACE FUNCTION public.push_device_session(p_installation text, p_session uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner();
begin
  update companion_private.push_devices set session_id = p_session where owner_id = o and installation_id = p_installation;
  return jsonb_build_object('signedIn', companion_private.push_signed_in(p_session));
end $function$
;
-- called by: companion_api
