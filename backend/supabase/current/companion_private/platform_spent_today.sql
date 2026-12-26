CREATE OR REPLACE FUNCTION companion_private.platform_spent_today()
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (select coalesce(sum(b.reserved_cost_minor + b.settled_cost_minor), 0) from public.compute_budgets b
      where b.period_start <= now() and now() < b.period_end
        and b.currency = (select currency from companion_private.platform_spend_cap))::bigint
    + ceil((select coalesce(sum(case u.kind when 'SPEAK' then u.amount / 1000000.0 * p.speak_cents_per_million
          else u.amount / 3600000.0 * p.hear_cents_per_hour end), 0)
      from companion_private.voice_usage u cross join companion_private.voice_prices p
      where u.created_at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC'))::bigint
$function$
;
-- called by: nobody but other functions
