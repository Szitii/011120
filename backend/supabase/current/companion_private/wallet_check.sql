CREATE OR REPLACE FUNCTION companion_private.wallet_check(p_owner uuid, p_cost_minor bigint, p_background boolean)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare p companion_private.wallet_policy%rowtype; w companion_private.wallets%rowtype;
begin
  select * into p from companion_private.wallet_policy;
  if not p.enabled then return null; end if;
  w := companion_private.wallet_for(p_owner);
  if w.state = 'FROZEN' then return 'FROZEN'; end if;
  if w.free_credits + w.paid_credits < p_cost_minor * p.credits_per_cent + (case when p_background then p.background_floor else 0 end) then
    return 'WALLET';
  end if;
  return null;
end $function$
;
-- called by: nobody but other functions
