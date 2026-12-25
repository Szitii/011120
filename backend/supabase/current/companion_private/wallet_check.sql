CREATE OR REPLACE FUNCTION companion_private.wallet_check(p_owner uuid, p_cost_minor bigint, p_background boolean)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare p companion_private.wallet_policy%rowtype; w companion_private.wallets%rowtype; v_need bigint; v_left bigint;
begin
  select * into p from companion_private.wallet_policy;
  if not p.enabled then return null; end if;
  w := companion_private.wallet_for(p_owner);
  if w.state = 'FROZEN' then return 'FROZEN'; end if;
  v_need := p_cost_minor * p.credits_per_cent;
  v_left := w.free_credits + w.paid_credits - w.owed_credits;
  if v_left < v_need + (case when p_background then p.background_floor else 0 end)
    or p_background and w.free_credits < v_need and not (select background_paid from companion_private.billing_policy) then
    return 'WALLET';
  end if;
  return null;
end $function$
;
-- called by: nobody but other functions
