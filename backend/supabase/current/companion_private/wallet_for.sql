CREATE OR REPLACE FUNCTION companion_private.wallet_for(p_owner uuid)
 RETURNS companion_private.wallets
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare w companion_private.wallets%rowtype; p companion_private.wallet_policy%rowtype;
begin
  insert into companion_private.wallets(owner_id) values (p_owner) on conflict do nothing;
  select * into w from companion_private.wallets where owner_id = p_owner for update;
  select * into p from companion_private.wallet_policy;
  if p.enabled and p.welcome_credits > 0
    and companion_private.wallet_book(p_owner, 'GRANT', p.welcome_version, p.welcome_credits, 0, null, null, null, 'welcome gift') then
    select * into w from companion_private.wallets where owner_id = p_owner;
  end if;
  return w;
end $function$
;
-- called by: nobody but other functions
