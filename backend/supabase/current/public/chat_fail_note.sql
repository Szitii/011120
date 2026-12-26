CREATE OR REPLACE FUNCTION public.chat_fail_note(p_reply uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner();
begin
  if p_reason is null or p_reason not in
    ('AUTH_FAILED', 'NO_BALANCE', 'RATE_LIMITED', 'NOT_FOUND', 'UNREACHABLE', 'BAD_ANSWER', 'BLOCKED_ADDRESS', 'ERROR', 'AGENT_OFFLINE', 'AGENT_KEY_EXPIRED') then
    raise exception using errcode='22023', message='invalid reason';
  end if;
  update companion_private.chat_messages m set failure_detail = p_reason
    from companion_private.chats c
    where m.id = p_reply and c.id = m.chat_id and c.owner_id = o and m.status = 'FAILED' and m.failure = 'ERROR';
  return jsonb_build_object('noted', found);
end $function$
;
-- called by: companion_api
