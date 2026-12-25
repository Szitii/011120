CREATE OR REPLACE FUNCTION companion_private.wallet_settle(p_owner uuid, p_request text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare n bigint;
begin
  select least(paid_credits, owed_credits) into n from companion_private.wallets where owner_id = p_owner for update;
  if n > 0 then perform companion_private.wallet_book(p_owner, 'REFUND', p_request || ':owed', 0, -n, p_owed => -n); end if;
end $function$
;
-- called by: nobody but other functions
