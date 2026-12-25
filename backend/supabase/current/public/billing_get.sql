CREATE OR REPLACE FUNCTION public.billing_get()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('accountToken', o.id,
    'products', case when r.sales then coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', g.code, 'kind', g.kind,
        'credits', g.credits, 'plan', g.plan, 'title', p.title)) order by g.kind, p.rank, g.credits, g.code)
      from companion_private.billing_products g left join companion_private.billing_plans p on p.code = g.plan
      where g.on_sale and (g.kind = 'MEMBERSHIP' or c.spendable)), '[]') else '[]' end,
    'membership', case when m.chain_id is not null then (select jsonb_strip_nulls(jsonb_build_object('plan', p.code, 'title', p.title, 'product', g.code,
        'store', m.store, 'state', m.state, 'expiresAt', m.expires_at, 'autoRenew', m.auto_renew))
      from companion_private.billing_products g join companion_private.billing_plans p on p.code = g.plan where g.code = m.product) end,
    'owedCredits', coalesce((select w.owed_credits from companion_private.wallets w where w.owner_id = o.id), 0))
  from (select companion_private.chat_owner() as id) o cross join companion_private.billing_policy r
    cross join lateral companion_private.billing_member(o.id) m
    cross join lateral (select p.enabled and not exists(select 1 from companion_private.wallets w where w.owner_id = o.id and w.state = 'FROZEN') as spendable
      from companion_private.wallet_policy p) c
$function$
;
-- called by: companion_api
