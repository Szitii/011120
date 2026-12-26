CREATE OR REPLACE FUNCTION companion_private.companion_life_forget()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- The rows before their ledger entries, the order life_finish takes them in.
  perform 1 from companion_private.companion_life where companion_id = new.id for update;
  perform companion_private.chat_abandon_compute(new.owner_id, l.compute_tx)
    from companion_private.companion_life l where l.companion_id = new.id and l.compute_tx is not null;
  delete from companion_private.companion_life where companion_id = new.id;
  return null;
end $function$
;
-- called by: nobody but other functions
