CREATE OR REPLACE FUNCTION companion_private.companion_mood_forget()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  delete from companion_private.companion_moods where companion_id = new.id;
  return null;
end $function$
;
-- called by: nobody but other functions
