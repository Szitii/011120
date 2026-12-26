CREATE OR REPLACE FUNCTION public.tool_request_open(p_reply uuid, p_claim uuid, p_server uuid, p_tool text, p_arguments jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner(); m companion_private.chat_messages%rowtype; v_id uuid;
begin
  select x.* into m from companion_private.chat_messages x join companion_private.chats c on c.id = x.chat_id
    where x.id = p_reply and x.claim_id = p_claim and x.status = 'PENDING' and c.owner_id = o;
  if not found then raise exception using errcode='55000', message='the turn moved on'; end if;
  if p_arguments is null or jsonb_typeof(p_arguments) <> 'object' or pg_column_size(p_arguments) > 20000
    or not exists(select 1 from companion_private.companion_tools k join companion_private.tool_servers s on s.id = k.server_id
      where k.companion_id = m.companion_id and s.id = p_server and s.enabled and p_tool = any(s.confirm_tools)
        and exists(select 1 from jsonb_array_elements(k.tools) t where t->>'name' = p_tool)) then
    raise exception using errcode='22023', message='invalid request';
  end if;
  insert into companion_private.tool_requests as r (message_id, companion_id, server_id, tool, arguments)
    values (m.id, m.companion_id, p_server, p_tool, p_arguments)
    on conflict (message_id) do update set server_id = excluded.server_id, tool = excluded.tool, arguments = excluded.arguments,
      status = 'PENDING', result = null, created_at = now(), decided_at = null
    returning r.id into v_id;
  return jsonb_build_object('id', v_id);
end $function$
;
-- called by: companion_api
