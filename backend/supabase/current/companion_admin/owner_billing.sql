CREATE OR REPLACE FUNCTION companion_admin.owner_billing(p_owner uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('ownerId', o.id,
    'wallet', (select jsonb_build_object('state', w.state, 'freeCredits', w.free_credits, 'paidCredits', w.paid_credits, 'owedCredits', w.owed_credits, 'updatedAt', w.updated_at)
      from companion_private.wallets w where w.owner_id = o.id),
    'plan', (select p.title from companion_private.billing_products g join companion_private.billing_plans p on p.code = g.plan
      where g.code = (companion_private.billing_member(o.id)).product),
    'memberships', coalesce((select jsonb_agg(jsonb_build_object('store', m.store, 'test', m.environment = 'SANDBOX', 'chainId', m.chain_id, 'product', m.product, 'state', m.state,
        'expiresAt', m.expires_at, 'graceUntil', m.grace_until, 'autoRenew', m.auto_renew, 'updatedAt', m.updated_at) order by m.expires_at desc, m.chain_id)
      from companion_private.billing_memberships m where m.owner_id = o.id), '[]'),
    'purchases', coalesce((select jsonb_agg(companion_private.billing_purchase_json(b) || jsonb_build_object('grantedAt', b.granted_at) order by b.purchased_at desc, b.id)
      from (select * from companion_private.billing_purchases where owner_id = o.id order by purchased_at desc, id limit 100) b), '[]'))
  from public.owners o where o.id = p_owner and not companion_private.data_hidden(o.id)
$function$
;
-- called by: companion_admin
