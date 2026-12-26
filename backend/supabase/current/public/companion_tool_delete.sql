CREATE OR REPLACE FUNCTION public.companion_tool_delete(p_companion uuid, p_server uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.owned_companion(p_companion); o uuid := companion_private.chat_owner();
begin
  delete from companion_private.companion_tools where companion_id = c and server_id = p_server;
  if not found then raise exception using errcode='P0001', message='tool server not found'; end if;
  update companion_private.tool_requests set status = 'DECLINED', decided_at = now()
    where companion_id = c and server_id = p_server and status = 'PENDING';
  insert into public.audit_events(owner_id, companion_id, actor_type, actor_id, action, target_type, target_id)
    values (o, c, 'OWNER', o, 'TOOL_DISCONNECT', 'TOOL_SERVER', p_server);
  return public.companion_tool_list(c);
end $function$
;
-- called by: companion_api
