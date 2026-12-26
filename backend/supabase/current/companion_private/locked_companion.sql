CREATE OR REPLACE FUNCTION companion_private.locked_companion(p_companion uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.owned_companion(p_companion);
begin
  perform 1 from public.companions where id = c and status <> 'DELETED' for no key update;
  if not found then raise exception using errcode='P0001', message='companion not found'; end if;
  return c;
end $function$
;
-- called by: nobody but other functions
