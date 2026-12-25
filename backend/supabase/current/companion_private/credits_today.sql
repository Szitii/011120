CREATE OR REPLACE FUNCTION companion_private.credits_today(p_owner uuid, p_companion uuid, OUT calls bigint, OUT cents numeric, OUT calls_here bigint, OUT cents_here numeric)
 RETURNS record
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select count(*) filter (where e.kind = 'HOLD'), coalesce(sum(x.cents), 0),
      count(*) filter (where e.kind = 'HOLD' and e.companion_id = p_companion), coalesce(sum(x.cents) filter (where e.companion_id = p_companion), 0)
    from companion_private.wallet_policy p cross join (select date_trunc('day', now() at time zone 'UTC') at time zone 'UTC' as day) t
    join companion_private.wallet_entries e on p.enabled and e.owner_id = p_owner and e.created_at >= t.day and (e.kind = 'HOLD' or e.kind = 'RELEASE' and exists(
      select 1 from companion_private.wallet_entries h where h.owner_id = p_owner and h.kind = 'HOLD' and h.request_id = e.request_id and h.created_at >= t.day))
    cross join lateral (select -(e.delta_free + e.delta_paid) / substring(e.price_version from '\d+')::numeric as cents) x
$function$
;
-- called by: nobody but other functions
