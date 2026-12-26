CREATE OR REPLACE FUNCTION companion_private.local_agent_enqueue()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c companion_private.chats%rowtype;
begin
  if new.status <> 'PENDING' or new.reply_to is null or new.reply_to not in ('OWNER', 'SELF', 'REMINDER') then return new; end if;
  select * into c from companion_private.chats where id = new.chat_id;
  if c.direct_companion_id is null or c.direct_companion_id <> new.companion_id then return new; end if;
  new.local_agent_key := companion_private.chat_binding(c.owner_id, c.direct_companion_id);
  if new.local_agent_key is null or new.reply_to <> 'OWNER' then return new; end if;
  select m.id into new.local_agent_input from companion_private.chat_messages m where m.chat_id = c.id
    and m.companion_id is null and m.status = 'SENT' and m.created_at = new.created_at order by m.id limit 1;
  return new;
end $function$
;
-- called by: nobody but other functions
