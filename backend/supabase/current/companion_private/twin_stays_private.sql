CREATE OR REPLACE FUNCTION companion_private.twin_stays_private()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if companion_private.companion_is_twin(new.companion_id) then
    raise exception using errcode='55000', message='twin stays private';
  end if;
  return new;
end $function$
;
-- called by: nobody but other functions
