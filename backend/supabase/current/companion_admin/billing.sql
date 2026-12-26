CREATE OR REPLACE FUNCTION companion_admin.billing()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'policy', (select jsonb_build_object('sales', r.sales, 'creditDailyCostMinor', r.credit_daily_cost_minor, 'backgroundPaid', r.background_paid,
        'lateHours', r.late_hours, 'testOwners', to_jsonb(r.test_owners), 'refundsToShow', r.refunds_to_show, 'updatedAt', r.updated_at) from companion_private.billing_policy r),
    'wallet', (select enabled from companion_private.wallet_policy),
    'plans', coalesce((select jsonb_agg(jsonb_build_object('code', p.code, 'title', p.title, 'rank', p.rank, 'dailyCalls', p.daily_calls, 'dailyCostMinor', p.daily_cost_minor,
        'ownerDailyCalls', p.owner_daily_calls, 'ownerDailyCostMinor', p.owner_daily_cost_minor, 'dailyVoice', p.daily_voice, 'dailyImages', p.daily_images,
        'members', (select count(distinct m.owner_id) from companion_private.billing_memberships m join companion_private.billing_products g on g.code = m.product
          where g.plan = p.code and m.environment = 'PRODUCTION' and m.state in ('ACTIVE', 'GRACE') and coalesce(m.grace_until, m.expires_at) > now())) order by p.rank, p.code)
      from companion_private.billing_plans p), '[]'),
    'products', coalesce((select jsonb_agg(jsonb_build_object('code', g.code, 'kind', g.kind, 'credits', g.credits, 'plan', g.plan, 'onSale', g.on_sale,
        'sold', (select count(*) from companion_private.billing_purchases b where b.product = g.code and b.environment = 'PRODUCTION')) order by g.kind, g.code)
      from companion_private.billing_products g), '[]'),
    -- Paid for and not given: a product the console does not know, or nobody it could be given to (an older
    -- month of a subscription somebody has claimed since is not one).
    'waiting', coalesce((select jsonb_agg(x.item order by x.at desc) from (
        select e.received_at as at, jsonb_build_object('store', e.store, 'transactionId', e.transaction_id, 'product', e.product, 'why', 'NOT_READY', 'at', e.received_at) as item
          from companion_private.billing_events e where e.result = 'NOT_READY' and e.kind = 'PURCHASE'
        union all select b.created_at, jsonb_build_object('store', b.store, 'transactionId', b.transaction_id, 'product', b.product, 'why', 'NO_OWNER', 'at', b.created_at)
          from companion_private.billing_purchases b where b.granted_at is null and b.environment = 'PRODUCTION' and b.refund_milli < 100000
            and not exists(select 1 from companion_private.billing_memberships m join public.owners o on o.id = m.owner_id
              where m.store = b.store and m.environment = b.environment and m.chain_id = b.chain_id)
        order by 1 desc limit 50) x), '[]'),
    'refunders', coalesce((select jsonb_agg(jsonb_build_object('ownerId', x.owner_id, 'refunds', x.n,
        'displayName', case when not companion_private.data_hidden(x.owner_id) then o.display_name end) order by x.n desc, x.owner_id)
      from (select b.owner_id, count(*) as n from companion_private.billing_purchases b cross join companion_private.billing_policy r
          where b.refund_milli > 0 and b.refund_signed_at > now() - interval '90 days' and b.environment = 'PRODUCTION' and b.owner_id is not null
          group by b.owner_id, r.refunds_to_show having count(*) >= r.refunds_to_show order by n desc, b.owner_id limit 50) x
      left join public.owners o on o.id = x.owner_id), '[]'))
$function$
;
-- called by: companion_admin
