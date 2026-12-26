CREATE OR REPLACE FUNCTION companion_private.group_chat_send_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if (tg_op = 'INSERT' and new.companion_id is null or tg_op = 'UPDATE' and new.status = 'PENDING' and old.status <> 'PENDING')
    and not companion_private.feature_on('GROUP_CHAT_SEND')
    and exists(select 1 from companion_private.chats c where c.id = new.chat_id and c.direct_companion_id is null) then
    raise exception using errcode='55000', message='group chats are paused';
  end if;
  return new;
end $function$
;
-- called by: nobody but other functions
