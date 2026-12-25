CREATE OR REPLACE FUNCTION companion_private.wallet_hold(p_owner uuid, p_companion uuid, p_tx uuid, p_cost_minor bigint, p_purpose text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare p companion_private.wallet_policy%rowtype; w companion_private.wallets%rowtype; need bigint; v_free bigint;
begin
  select * into p from companion_private.wallet_policy;
  if not p.enabled then return; end if;
  select * into w from companion_private.wallets where owner_id = p_owner for update;
  need := p_cost_minor * p.credits_per_cent;
  v_free := least(need, w.free_credits);
  perform companion_private.wallet_book(p_owner, 'HOLD', p_tx::text, -v_free, -(need - v_free), p_purpose, p_companion,
    companion_private.wallet_price_version(p.credits_per_cent));
  insert into companion_private.wallet_holds(compute_tx, owner_id, free_held, paid_held, credits_per_cent, purpose, companion_id)
    values (p_tx, p_owner, v_free, need - v_free, p.credits_per_cent, p_purpose, p_companion);
end $function$
;
-- called by: nobody but other functions
