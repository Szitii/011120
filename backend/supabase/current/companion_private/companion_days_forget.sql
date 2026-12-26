CREATE OR REPLACE FUNCTION companion_private.companion_days_forget()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  delete from companion_private.companion_days where companion_id = new.id;
  delete from companion_private.companion_secrets where companion_id = new.id;
  return null;
end $function$
;
-- called by: nobody but other functions
