CREATE OR REPLACE FUNCTION companion_private.wallet_close(p_tx uuid, p_cost_minor bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare h companion_private.wallet_holds%rowtype; back bigint; back_paid bigint;
begin
  select * into h from companion_private.wallet_holds where compute_tx = p_tx;
  if not found then return; end if;
  perform 1 from companion_private.wallets where owner_id = h.owner_id for update;
  select * into h from companion_private.wallet_holds where compute_tx = p_tx for update;
  if not found then return; end if;
  back := greatest(0, h.free_held + h.paid_held - coalesce(p_cost_minor, 0) * h.credits_per_cent);
  back_paid := least(back, h.paid_held);
  perform companion_private.wallet_book(h.owner_id, 'RELEASE', p_tx::text, back - back_paid, back_paid, h.purpose, h.companion_id,
    companion_private.wallet_price_version(h.credits_per_cent));
  perform companion_private.wallet_settle(h.owner_id, p_tx::text);
  delete from companion_private.wallet_holds where compute_tx = p_tx;
end $function$
;
-- called by: nobody but other functions
