CREATE OR REPLACE FUNCTION companion_private.summary_forget(p_companion uuid, p_at timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a companion_private.memory_notes%rowtype;
begin
  select * into a from companion_private.memory_notes where companion_id = p_companion for update;
  if a.claim_id is not null and p_at <= a.pending_until then
    perform companion_private.chat_abandon_compute(companion_private.chat_owner(), a.compute_tx);
    update companion_private.memory_notes set claim_id = null, claimed_at = null, pending_until = null, compute_tx = null
      where companion_id = p_companion;
  end if;
  delete from companion_private.chat_summaries s using companion_private.chats c
    where c.id = s.chat_id and c.direct_companion_id = p_companion and p_at <= s.covers_until;
end $function$
;
-- called by: nobody but other functions
