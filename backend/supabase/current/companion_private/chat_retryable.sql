CREATE OR REPLACE FUNCTION companion_private.chat_retryable(m companion_private.chat_messages)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if m.status <> 'FAILED' or (m.failure = 'UNAVAILABLE' and m.local_agent_key is not null) then return false; end if;
  return (m.local_agent_key is null) = not exists(select 1 from companion_private.chats c where c.id = m.chat_id
    and companion_private.chat_binding(c.owner_id, c.direct_companion_id) is not null);
end $function$
;
-- called by: nobody but other functions
