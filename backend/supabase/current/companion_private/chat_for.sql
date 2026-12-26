CREATE OR REPLACE FUNCTION companion_private.chat_for(p_chat uuid)
 RETURNS companion_private.chats
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c companion_private.chats%rowtype;
begin
  select * into c from companion_private.chats where id = p_chat and owner_id = companion_private.chat_owner() for update;
  if not found then raise exception using errcode='P0001', message='chat not found'; end if;
  return c;
end $function$
;
-- called by: nobody but other functions
