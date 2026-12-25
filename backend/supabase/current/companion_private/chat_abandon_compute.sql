CREATE OR REPLACE FUNCTION companion_private.chat_abandon_compute(p_owner uuid, p_tx uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare t public.compute_transactions%rowtype; latest text;
begin
  -- The wallet before the budget, as in chat_settle.
  perform 1 from companion_private.wallets w where w.owner_id = p_owner and exists(select 1
    from companion_private.wallet_holds h where h.compute_tx = p_tx and h.owner_id = p_owner) for update;
  select * into t from public.compute_transactions where id = p_tx and owner_id = p_owner for update;
  if not found then return; end if;
  select status into latest from public.compute_ledger_entries where transaction_id = p_tx order by sequence desc limit 1;
  if latest = 'STARTED' then
    perform companion_private.settle_compute_transaction(p_owner, p_tx, t.estimated_input_tokens, t.max_output_tokens,
      t.reserved_cost_minor, 'FAILED', 'CHAT_ABANDONED', null);
  end if;
  perform companion_private.wallet_close(p_tx, null);
end $function$
;
-- called by: nobody but other functions
