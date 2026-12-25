CREATE OR REPLACE FUNCTION companion_private.memory_notes_for(p_companion uuid)
 RETURNS companion_private.memory_notes
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a companion_private.memory_notes%rowtype; c uuid := companion_private.owned_companion(p_companion);
begin
  insert into companion_private.memory_notes(companion_id) values (c) on conflict do nothing;
  select * into a from companion_private.memory_notes where companion_id = c for update;
  return a;
end $function$
;
-- called by: nobody but other functions
