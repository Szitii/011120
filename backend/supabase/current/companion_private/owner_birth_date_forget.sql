CREATE OR REPLACE FUNCTION companion_private.owner_birth_date_forget()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  delete from companion_private.owner_birth_dates where owner_id = new.id;
  return null;
end $function$
;
-- called by: nobody but other functions
