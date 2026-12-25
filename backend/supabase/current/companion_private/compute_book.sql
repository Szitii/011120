CREATE OR REPLACE FUNCTION companion_private.compute_book(p_owner uuid, p_companion uuid, p_reason text, p_event_type text, p_event uuid, p_purpose text, p_background boolean, p_provider text, p_model text, p_pricing_version text, p_input_tokens bigint, p_output_tokens bigint, p_cost_minor bigint, p_prompt_version text, p_memory_version text, p_router_version text, p_trace text, p_attempt integer, p_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare q companion_private.chat_quota%rowtype; cap companion_private.platform_spend_cap%rowtype; r record; today public.compute_budgets%rowtype;
  day timestamptz := date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';
  v_spent bigint; v_calls bigint; v_cost bigint; v_share numeric := case when p_background then 0.75 else 1 end;
  v_wallet boolean := (select enabled from companion_private.wallet_policy); v_used_up text; v_refused text; paid record;
begin
  if not companion_private.model_enabled(p_provider, p_model) then
    return jsonb_build_object('decision', 'DISABLED');
  end if;
  -- Locked, so two calls cannot both fit under the cap with room for one. The Owner's limit below
  -- relies on this lock too.
  select * into cap from companion_private.platform_spend_cap for update;
  if cap.enabled then
    v_spent := companion_private.platform_spent_today() + p_cost_minor;
    if v_spent > cap.daily_cost_minor then
      perform companion_private.limit_hit('PLATFORM');
      return jsonb_build_object('decision', 'DISABLED', 'reason', 'PLATFORM_LIMIT');
    elsif p_background and v_spent > cap.daily_cost_minor * 0.9 then
      return jsonb_build_object('decision', 'DISABLED', 'reason', 'PLATFORM_LIMIT');
    end if;
  end if;
  q := companion_private.owner_quota(p_owner);
  -- The wallet is locked before the budget, the order chat_settle takes them in.
  if v_wallet then perform companion_private.wallet_for(p_owner); end if;
  -- Today's free budget (the UTC day), created on first use. If another budget already covers part
  -- of today, none is created and the reservation below finds no budget: QUOTA.
  insert into public.compute_budgets(owner_id, companion_id, period_start, period_end, max_model_calls,
      max_input_tokens, max_output_tokens, max_cost_minor, currency)
    select p_owner, p_companion, day, day + interval '1 day', q.daily_calls, q.daily_calls::bigint * 16000,
      q.daily_calls::bigint * 2000, q.daily_cost_minor, q.currency
    where not exists(select 1 from public.compute_budgets b where b.owner_id = p_owner and b.companion_id = p_companion
      and b.period_start <= now() and now() < b.period_end)
    on conflict do nothing;
  -- While the wallet is on, today's budget must also hold what credits pay for: it does not stop the
  -- Companion then, and the day's quota is looked at here.
  if v_wallet then
    update public.compute_budgets set max_model_calls = 1000000, max_input_tokens = 1000000000000,
        max_output_tokens = 1000000000000, max_cost_minor = 100000000
      where owner_id = p_owner and companion_id = p_companion and period_start <= now() and now() < period_end
        and max_model_calls < 1000000;
  else
    -- The wallet was turned off today: today's budget goes back to the day's quota at once (what was
    -- already spent today counts against it), not at the next UTC day.
    update public.compute_budgets set max_model_calls = q.daily_calls, max_input_tokens = q.daily_calls::bigint * 16000,
        max_output_tokens = q.daily_calls::bigint * 2000, max_cost_minor = q.daily_cost_minor
      where owner_id = p_owner and companion_id = p_companion and period_start <= now() and now() < period_end
        and max_model_calls >= 1000000;
  end if;
  select * into paid from companion_private.credits_today(p_owner, p_companion);
  -- All the Owner's Companions together, a deleted one's calls of today included.
  select coalesce(sum(x.reserved_calls + x.settled_calls), 0), coalesce(sum(x.reserved_cost_minor + x.settled_cost_minor), 0)
    into v_calls, v_cost from public.compute_budgets x
    where x.owner_id = p_owner and x.period_start <= now() and now() < x.period_end;
  select * into today from public.compute_budgets x
    where x.owner_id = p_owner and x.companion_id = p_companion and x.period_start <= now() and now() < x.period_end;
  if v_calls - paid.calls + 1 > q.owner_daily_calls * v_share or v_cost - paid.cents + p_cost_minor > q.owner_daily_cost_minor * v_share then
    v_used_up := 'OWNER_LIMIT';
  -- Without the wallet the budget itself stops a reply (BUDGET_EXHAUSTED, from the ledger below).
  elsif (v_wallet or p_background)
    and (today.reserved_calls + today.settled_calls - paid.calls_here + 1 > (case when v_wallet then q.daily_calls else today.max_model_calls end) * v_share
      or today.reserved_cost_minor + today.settled_cost_minor - paid.cents_here + p_cost_minor > (case when v_wallet then q.daily_cost_minor else today.max_cost_minor end) * v_share) then
    v_used_up := case when p_background then 'KEPT_FOR_REPLIES' else 'BUDGET_EXHAUSTED' end;
  end if;
  if v_used_up is not null then
    v_refused := v_used_up;
    if v_wallet then
      v_refused := companion_private.wallet_check(p_owner, p_cost_minor, p_background);
      if v_refused is null and paid.cents + p_cost_minor > (select credit_daily_cost_minor from companion_private.billing_policy) then
        v_refused := 'CREDIT_LIMIT';
      end if;
    end if;
    if v_refused is not null then
      if v_used_up = 'OWNER_LIMIT' and not p_background then perform companion_private.limit_hit('OWNER', p_owner::text); end if;
      return jsonb_build_object('decision', 'QUOTA', 'reason', v_refused);
    end if;
  end if;
  begin
    select * into r from companion_private.reserve_compute_transaction(p_owner, p_companion, null,
      p_reason, p_event_type, p_event, p_provider, null, p_model, p_model, 'OWNER', q.currency, p_pricing_version,
      p_input_tokens, p_output_tokens, p_cost_minor,
      p_prompt_version, (select i.version from public.companions x join public.companion_identities i on i.id = x.current_identity_version_id
        where x.id = p_companion), null, p_memory_version, 'encounter-safety/0.1.0', p_router_version,
      p_trace, p_attempt, null, p_key,
      encode(sha256(convert_to(concat_ws(':', p_key, p_provider, p_model, p_input_tokens, p_output_tokens, p_cost_minor),'UTF8')), 'hex'));
  exception when sqlstate 'P0001' then -- no budget covers now
    return jsonb_build_object('decision', 'QUOTA', 'reason', 'NO_BUDGET');
  end;
  if r.decision <> 'RESERVED' then return jsonb_build_object('decision', 'QUOTA', 'reason', r.outcome_code); end if;
  perform companion_private.start_compute_transaction(p_owner, r.transaction_id);
  -- Credits only for what the day's quota does not cover.
  if v_used_up is not null then perform companion_private.wallet_hold(p_owner, p_companion, r.transaction_id, p_cost_minor, p_purpose); end if;
  return jsonb_build_object('decision', 'RESERVED', 'transactionId', r.transaction_id);
end $function$
;
-- called by: nobody but other functions
