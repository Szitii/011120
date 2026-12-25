CREATE OR REPLACE FUNCTION public.tool_request_decline(p_chat uuid, p_request uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c companion_private.chats%rowtype; t companion_private.tool_requests%rowtype;
begin
  c := companion_private.chat_for(p_chat);
  update companion_private.tool_requests r set status = 'DECLINED', decided_at = now()
    from companion_private.chat_messages m
    where r.id = p_request and m.id = r.message_id and m.chat_id = c.id and r.status = 'PENDING' returning r.* into t;
  if not found then raise exception using errcode='55000', message='request is not waiting'; end if;
  return companion_private.tool_request_json(t);
end $function$
;
-- called by: companion_api
