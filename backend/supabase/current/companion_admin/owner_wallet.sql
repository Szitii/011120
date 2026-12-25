CREATE OR REPLACE FUNCTION companion_admin.owner_wallet(p_owner uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when not companion_private.data_hidden(p_owner) then jsonb_build_object(
    'enabled', (select p.enabled from companion_private.wallet_policy p),
    'wallet', (select jsonb_build_object('freeCredits', w.free_credits, 'paidCredits', w.paid_credits, 'owedCredits', w.owed_credits, 'state', w.state)
      from companion_private.wallets w where w.owner_id = p_owner),
    'entries', coalesce((select jsonb_agg(jsonb_build_object('at', e.created_at, 'kind', e.kind, 'purpose', e.purpose, 'free', e.delta_free, 'paid', e.delta_paid, 'owed', e.delta_owed,
        'note', e.note, 'operator', e.operator) order by e.id desc)
      from (select * from companion_private.wallet_entries x where x.owner_id = p_owner order by x.id desc limit 30) e), '[]')) end
$function$
;
-- called by: companion_admin, companion_support
