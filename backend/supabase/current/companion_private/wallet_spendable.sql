CREATE OR REPLACE FUNCTION companion_private.wallet_spendable(w companion_private.wallets)
 RETURNS bigint
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select case when w.state = 'FROZEN' then 0 else greatest(0, w.free_credits + w.paid_credits - coalesce((to_jsonb(w)->>'owed_credits')::bigint, 0)) end
$function$
;
-- called by: nobody but other functions
