CREATE OR REPLACE FUNCTION companion_private.push_devices_forget()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  delete from companion_private.push_devices where owner_id = new.id;
  return new;
end $function$
;
-- called by: nobody but other functions
