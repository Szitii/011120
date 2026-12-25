CREATE OR REPLACE FUNCTION public.tool_request_take(p_chat uuid, p_request uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c companion_private.chats%rowtype; t companion_private.tool_requests%rowtype; v jsonb;
begin
  c := companion_private.chat_for(p_chat);
  select r.* into t from companion_private.tool_requests r join companion_private.chat_messages m on m.id = r.message_id
    where r.id = p_request and m.chat_id = c.id and m.status = 'SENT' and r.status = 'PENDING'
      and r.created_at > now() - interval '15 minutes' for update of r;
  if not found or not companion_private.feature_on('COMPANION_TOOLS') then
    raise exception using errcode='55000', message='request is not waiting';
  end if;
  select jsonb_build_object('id', t.id, 'companionId', t.companion_id, 'serverKey', s.key, 'url', s.url, 'secret', k.secret,
      'tool', t.tool, 'arguments', t.arguments) into v
    from companion_private.companion_tools k join companion_private.tool_servers s on s.id = k.server_id
    where k.companion_id = t.companion_id and s.id = t.server_id and s.enabled and t.tool = any(s.confirm_tools);
  if v is null then raise exception using errcode='55000', message='request is not waiting'; end if;
  if companion_private.tool_calls_used() >= (select q.daily_tool_calls from companion_private.chat_quota q) then
    raise exception using errcode='55000', message='tool call limit reached';
  end if;
  update companion_private.tool_requests set status = 'RUNNING', decided_at = now() where id = t.id;
  return v;
end $function$
;
-- called by: companion_api
