CREATE OR REPLACE FUNCTION companion_private.anniversary_for(p_companion uuid)
 RETURNS companion_private.anniversaries
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s companion_private.anniversaries%rowtype;
begin
  if not companion_private.chat_companion_ok(companion_private.chat_owner(), p_companion) then
    raise exception using errcode='P0001', message='companion not found';
  end if;
  if current_setting('transaction_read_only') = 'on' then
    select * into s from companion_private.anniversaries where companion_id = p_companion;
    if found then return s; end if;
  end if;
  insert into companion_private.anniversaries(companion_id) values (p_companion) on conflict do nothing;
  select * into s from companion_private.anniversaries where companion_id = p_companion for update;
  return s;
end $function$
;
-- called by: nobody but other functions
