CREATE OR REPLACE FUNCTION companion_private.chat_settings_for(p_companion uuid)
 RETURNS companion_private.chat_settings
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s companion_private.chat_settings%rowtype;
begin
  if not companion_private.chat_companion_ok(companion_private.chat_owner(), p_companion) then
    raise exception using errcode='P0001', message='companion not found';
  end if;
  select * into s from companion_private.chat_settings where companion_id = p_companion;
  if not found then
    insert into companion_private.chat_settings(companion_id) values (p_companion) on conflict do nothing;
    select * into s from companion_private.chat_settings where companion_id = p_companion;
  end if;
  return s;
end $function$
;
-- called by: nobody but other functions
