CREATE OR REPLACE FUNCTION companion_private.billing_member(p_owner uuid)
 RETURNS companion_private.billing_memberships
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select m from companion_private.billing_memberships m
    join companion_private.billing_products g on g.code = m.product
    join companion_private.billing_plans p on p.code = g.plan
    cross join companion_private.billing_policy r
  where m.owner_id = p_owner and m.state in ('ACTIVE', 'GRACE')
    and now() < coalesce(case when m.state = 'GRACE' then m.grace_until end, m.expires_at) + make_interval(hours => r.late_hours)
    and (m.environment = 'PRODUCTION' or m.owner_id = any(r.test_owners))
  order by p.rank desc, m.expires_at desc limit 1
$function$
;
-- called by: nobody but other functions
