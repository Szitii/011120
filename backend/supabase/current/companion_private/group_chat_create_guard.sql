CREATE OR REPLACE FUNCTION companion_private.group_chat_create_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.direct_companion_id is null and not companion_private.feature_on('GROUP_CHAT_CREATE') then
    raise exception using errcode='55000', message='group chats are paused';
  end if;
  return new;
end $function$
;
-- called by: nobody but other functions
