CREATE OR REPLACE FUNCTION companion_private.owner_city_forget()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  delete from companion_private.owner_cities where owner_id = new.id;
  return null;
end $function$
;
-- called by: nobody but other functions
