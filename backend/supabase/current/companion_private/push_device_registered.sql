CREATE OR REPLACE FUNCTION companion_private.push_device_registered()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  new.session_id := null;
  return new;
end $function$
;
-- called by: nobody but other functions
