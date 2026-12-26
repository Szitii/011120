CREATE OR REPLACE FUNCTION companion_private.day_money_left(p_owner uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare day timestamptz := date_trunc('day', now() at time zone 'UTC') at time zone 'UTC'; v_daily numeric;
  v_member regproc := to_regproc('companion_private.owner_quota');
begin
  if v_member is null then select q.owner_daily_cost_minor into v_daily from companion_private.chat_quota q;
  else execute format('select q.owner_daily_cost_minor from %s($1) q', v_member) into v_daily using p_owner; end if;
  return v_daily
    - coalesce((select sum(b.reserved_cost_minor + b.settled_cost_minor) from public.compute_budgets b
        where b.owner_id = p_owner and b.period_start <= now() and now() < b.period_end), 0)
    - coalesce((select sum(case u.kind when 'SPEAK' then u.amount * v.speak_cents_per_million / 1000000 else u.amount * v.hear_cents_per_hour / 3600000 end)
        from companion_private.voice_usage u cross join companion_private.voice_prices v where u.owner_id = p_owner and u.created_at >= day), 0)
    + coalesce((select sum(-(e.delta_free + e.delta_paid) / substring(e.price_version from '[0-9]+')::numeric)
        from companion_private.wallet_policy p join companion_private.wallet_entries e on p.enabled and e.owner_id = p_owner and e.created_at >= day
          and (e.kind in ('HOLD', 'USE') or e.kind = 'RELEASE' and exists(select 1 from companion_private.wallet_entries h
            where h.owner_id = p_owner and h.kind = 'HOLD' and h.request_id = e.request_id and h.created_at >= day))), 0);
end $function$
;
-- called by: nobody but other functions
