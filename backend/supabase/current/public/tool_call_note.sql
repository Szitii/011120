CREATE OR REPLACE FUNCTION public.tool_call_note(p_companion uuid, p_server_key text, p_tool text, p_ok boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.owned_companion(p_companion);
begin
  insert into companion_private.tool_calls(owner_id, companion_id, server_key, tool, ok)
    values (companion_private.chat_owner(), c, left(p_server_key, 31), left(p_tool, 100), coalesce(p_ok, false));
end $function$
;
-- called by: companion_api
