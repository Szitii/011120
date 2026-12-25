CREATE OR REPLACE FUNCTION public.wallet_get()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner(); p companion_private.wallet_policy%rowtype; w companion_private.wallets%rowtype;
  held bigint; v_daily jsonb; q companion_private.chat_quota%rowtype; day timestamptz := date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';
begin
  if o is null then raise exception using errcode='42501', message='active Owner authentication is required'; end if;
  select * into p from companion_private.wallet_policy;
  q := companion_private.owner_quota(o);
  select jsonb_build_object('usedCalls', case when b.cost - c.cents >= q.owner_daily_cost_minor then q.owner_daily_calls else least(b.calls - c.calls, q.owner_daily_calls) end,
      'maxCalls', q.owner_daily_calls, 'resetsAt', day + interval '24 hours')
    into v_daily from (select coalesce(sum(x.reserved_calls + x.settled_calls), 0) as calls, coalesce(sum(x.reserved_cost_minor + x.settled_cost_minor), 0) as cost
      from public.compute_budgets x where x.owner_id = o and x.period_start <= now() and now() < x.period_end) b
    cross join companion_private.credits_today(o, null) c;
  if not p.enabled then return jsonb_build_object('enabled', false, 'daily', v_daily); end if;
  w := companion_private.wallet_for(o);
  select coalesce(sum(free_held + paid_held), 0) into held from companion_private.wallet_holds where owner_id = o;
  return jsonb_build_object('enabled', true, 'daily', v_daily, 'state', w.state, 'available', greatest(0, w.free_credits + w.paid_credits - w.owed_credits),
    'freeCredits', w.free_credits, 'paidCredits', w.paid_credits, 'reserved', held,
    'creditsPerCent', p.credits_per_cent, 'priceVersion', companion_private.wallet_price_version(p.credits_per_cent),
    'version', w.version);
end $function$
;
-- called by: companion_api
