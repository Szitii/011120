CREATE OR REPLACE FUNCTION companion_admin.chat_access_request(p_chat uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c companion_private.chats%rowtype; r companion_private.chat_access_requests%rowtype; v_reason text := companion_private.admin_reason(p_reason);
begin
  select * into c from companion_private.chats where id = p_chat;
  if not found then raise exception using errcode='P0001', message='chat not found'; end if;
  if companion_private.data_hidden(c.owner_id) then raise exception using errcode='42501', message='data access not granted'; end if;
  perform pg_advisory_xact_lock(hashtextextended('chat-access:' || session_user || ':' || p_chat::text, 0));
  select * into r from companion_private.chat_access_requests where chat_id = p_chat and requested_by = session_user
    and (status = 'PENDING' or (status = 'APPROVED' and expires_at > now())) order by created_at desc limit 1;
  if found then return companion_private.chat_access_json(r); end if;
  insert into companion_private.chat_access_requests(chat_id, owner_id, reason) values (c.id, c.owner_id, v_reason) returning * into r;
  perform companion_private.admin_note('REQUEST_CHAT_ACCESS', 'CHAT', c.id::text, c.owner_id, v_reason, jsonb_build_object('request', r.id));
  return companion_private.chat_access_json(r);
end $function$
;
-- called by: companion_admin, companion_support
