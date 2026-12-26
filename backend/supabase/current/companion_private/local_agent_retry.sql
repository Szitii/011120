CREATE OR REPLACE FUNCTION companion_private.local_agent_retry()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare binding uuid;
begin
  if old.status <> 'FAILED' or new.status <> 'PENDING' then return new; end if;
  select companion_private.chat_binding(c.owner_id, c.direct_companion_id) into binding
    from companion_private.chats c where c.id = new.chat_id;
  if (new.local_agent_key is null) <> (binding is null)
  then raise exception using errcode='55000', message='retry requires the original private chat binding'; end if;
  new.local_agent_key := binding;
  new.local_agent_result := null;
  return new;
end $function$
;
-- called by: nobody but other functions
