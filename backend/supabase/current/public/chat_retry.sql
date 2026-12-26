CREATE OR REPLACE FUNCTION public.chat_retry(p_chat uuid, p_message uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c companion_private.chats%rowtype; m companion_private.chat_messages%rowtype;
begin
  c := companion_private.chat_for(p_chat);
  select * into m from companion_private.chat_messages where id = p_message and chat_id = c.id and companion_id is not null;
  if not found then raise exception using errcode='P0001', message='message not found'; end if;
  if not companion_private.chat_retryable(m) then raise exception using errcode='55000', message='message cannot be retried'; end if;
  -- Asked again by the Owner, so it must answer now.
  update companion_private.chat_messages set status = 'PENDING', failure = null, failure_detail = null, shown_at = null, optional = false,
    typing_at = now() + companion_private.chat_seconds(1), claim_id = null, claimed_at = null, attempts = 0 where id = m.id;
  return companion_private.chat_progress(c);
end $function$
;
-- called by: companion_api
