CREATE OR REPLACE FUNCTION companion_private.chat_images_used()
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select count(*) from companion_private.chat_images i
    join companion_private.chat_messages m on m.id = i.message_id
    join companion_private.chats c on c.id = m.chat_id
  where c.owner_id = companion_private.chat_owner()
    and i.created_at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC'
$function$
;
-- called by: nobody but other functions
