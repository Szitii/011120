CREATE OR REPLACE FUNCTION companion_private.dm_mine(p_conversation uuid, p_me uuid)
 RETURNS companion_private.dm_conversations
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c companion_private.dm_conversations%rowtype;
begin
  select x.* into c from companion_private.dm_conversations x
    join companion_private.dm_members mm on mm.conversation_id = x.id and mm.actor_id = p_me
    where x.id = p_conversation for update of x;
  if not found then raise exception using errcode='P0001', message='conversation not found'; end if;
  return c;
end $function$
;
-- called by: nobody but other functions
