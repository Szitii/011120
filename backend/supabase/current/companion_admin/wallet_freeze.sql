CREATE OR REPLACE FUNCTION companion_admin.wallet_freeze(p_owner uuid, p_frozen boolean, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_state text := case when p_frozen then 'FROZEN' else 'ACTIVE' end;
begin
  if p_frozen is null or not exists(select 1 from public.owners where id = p_owner) then
    raise exception using errcode='P0001', message='owner not found';
  end if;
  if (companion_private.wallet_for(p_owner)).state = v_state then
    raise exception using errcode='55000', message='wallet already in that state';
  end if;
  update companion_private.wallets set state = v_state, version = version + 1, updated_at = now() where owner_id = p_owner;
  perform companion_private.admin_note(case when p_frozen then 'WALLET_FREEZE' else 'WALLET_UNFREEZE' end, 'OWNER', p_owner::text, p_owner, p_reason);
end $function$
;
-- called by: companion_admin
