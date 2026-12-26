CREATE OR REPLACE FUNCTION companion_private.local_agent_require_idle(p_owner uuid, p_companion uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid;
begin
  select id into c from companion_private.chats where owner_id = p_owner and direct_companion_id = p_companion for update;
  if exists(select 1 from companion_private.chat_messages where chat_id = c and status = 'PENDING') then
    raise exception using errcode='55000', message='wait until pending replies finish';
  end if;
end $function$
;
-- called by: nobody but other functions
