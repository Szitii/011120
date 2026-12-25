CREATE OR REPLACE FUNCTION companion_private.owned_companion(p_companion uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not companion_private.chat_companion_ok(companion_private.chat_owner(), p_companion) then
    raise exception using errcode='P0001', message='companion not found';
  end if;
  return p_companion;
end $function$
;
-- called by: nobody but other functions
