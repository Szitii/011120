CREATE OR REPLACE FUNCTION companion_private.wallet_book(p_owner uuid, p_kind text, p_request text, p_free bigint, p_paid bigint, p_purpose text DEFAULT NULL::text, p_companion uuid DEFAULT NULL::uuid, p_price_version text DEFAULT NULL::text, p_note text DEFAULT NULL::text, p_owed bigint DEFAULT 0)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  insert into companion_private.wallet_entries(owner_id, kind, request_id, purpose, companion_id, delta_free, delta_paid, delta_owed,
      price_version, note, operator)
    values (p_owner, p_kind, p_request, p_purpose, p_companion, p_free, p_paid, p_owed, p_price_version, p_note,
      case when p_kind = 'ADJUST' then session_user::text end)
    on conflict (owner_id, kind, request_id) do nothing;
  if not found then return false; end if;
  update companion_private.wallets set free_credits = free_credits + p_free, paid_credits = paid_credits + p_paid,
    owed_credits = owed_credits + p_owed, version = version + 1, updated_at = now() where owner_id = p_owner;
  return true;
end $function$
;
-- called by: nobody but other functions
