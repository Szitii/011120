CREATE OR REPLACE FUNCTION companion_private.billing_membership(p_store text, p_environment text, p_chain text, p_product text, p_owner uuid, p_state text, p_began timestamp with time zone, p_expires timestamp with time zone, p_grace timestamp with time zone, p_renew boolean, p_signed timestamp with time zone, p_whole boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m companion_private.billing_memberships%rowtype; v_owner uuid := p_owner;
begin
  insert into companion_private.billing_memberships(store, environment, chain_id, owner_id, product, state, began_at, expires_at, grace_until, auto_renew, signed_at)
    values (p_store, p_environment, p_chain, p_owner, p_product, p_state, p_began, p_expires, p_grace, p_renew, p_signed) on conflict do nothing;
  if not found then
    select * into m from companion_private.billing_memberships where store = p_store and environment = p_environment and chain_id = p_chain for update;
    v_owner := case when p_began >= m.began_at then coalesce(p_owner, m.owner_id) else coalesce(m.owner_id, p_owner) end;
    if v_owner is distinct from m.owner_id or p_began > m.began_at then
      update companion_private.billing_memberships set owner_id = v_owner, began_at = greatest(p_began, m.began_at), updated_at = now()
        where store = p_store and environment = p_environment and chain_id = p_chain;
    end if;
    if p_whole and m.signed_at <= p_signed
      or m.signed_at < p_signed and (p_began > m.began_at or p_began = m.began_at and p_state = 'REVOKED') then
      update companion_private.billing_memberships set product = p_product, state = p_state, expires_at = p_expires, grace_until = p_grace,
          auto_renew = p_renew, signed_at = p_signed, updated_at = now()
        where store = p_store and environment = p_environment and chain_id = p_chain;
    end if;
  end if;
  if v_owner is not null then perform companion_private.owner_quota_today(v_owner); end if;
  if m.owner_id <> v_owner then perform companion_private.owner_quota_today(m.owner_id); end if;
end $function$
;
-- called by: nobody but other functions
