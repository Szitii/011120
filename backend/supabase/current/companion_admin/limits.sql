CREATE OR REPLACE FUNCTION companion_admin.limits()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'owner', jsonb_build_object('dailyCalls', q.owner_daily_calls, 'dailyCostMinor', q.owner_daily_cost_minor, 'currency', q.currency),
    'awayDays', q.away_days,
    'today', jsonb_build_object(
      'cap', jsonb_build_object('enabled', c.enabled, 'dailyCostMinor', c.daily_cost_minor, 'currency', c.currency,
        'spentMinor', companion_private.platform_spent_today(),
        'reachedAt', h.last_at, 'changedAt', c.updated_at),
      'owners', coalesce((select jsonb_agg(jsonb_build_object('ownerId', x.subject, 'displayName', case when not companion_private.data_hidden(o.id) then o.display_name end, 'at', x.first_at) order by x.first_at desc)
        from (select * from companion_private.limit_hits where day = d.today and kind = 'OWNER' order by first_at desc limit 20) x
        left join public.owners o on o.id = x.subject::uuid), '[]'),
      'ownerCount', (select count(*) from companion_private.limit_hits where day = d.today and kind = 'OWNER'),
      'providers', coalesce((select jsonb_agg(jsonb_build_object('provider', x.subject, 'at', x.last_at) order by x.subject)
        from companion_private.limit_hits x where x.day = d.today and x.kind = 'PROVIDER'), '[]'),
      'keys', coalesce((select jsonb_agg(k.name order by k.name) from companion_private.model_keys k
        where k.used in ('STORED', 'ENV') and k.balance->'ok' = 'true' and k.balance->'enough' = 'false'), '[]'),
      'failing', coalesce((select jsonb_agg(jsonb_build_object('name', k.name, 'why', k.balance->>'why') order by k.name) from companion_private.model_keys k
        where k.used in ('STORED', 'ENV') and k.balance->'ok' = 'false'), '[]')))
  from companion_private.chat_quota q cross join companion_private.platform_spend_cap c
    cross join (select (now() at time zone 'UTC')::date as today) d
    left join companion_private.limit_hits h on h.day = d.today and h.kind = 'PLATFORM'
$function$
;
-- called by: companion_admin
