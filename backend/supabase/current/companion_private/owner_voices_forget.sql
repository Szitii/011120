CREATE OR REPLACE FUNCTION companion_private.owner_voices_forget()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  delete from companion_private.owner_voices where owner_id = new.id and status = 'CLONING' and provider_voice is null;
  update companion_private.owner_voices set status = 'REMOVED', removed_at = now() where owner_id = new.id and status in ('CLONING', 'READY');
  return null;
end $function$
;
-- called by: nobody but other functions
