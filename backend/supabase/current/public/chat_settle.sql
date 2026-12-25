CREATE OR REPLACE FUNCTION public.chat_settle(p_transaction uuid, p_input_tokens bigint, p_output_tokens bigint, p_cost_minor numeric, p_ok boolean, p_cached_tokens bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner(); v_due numeric; v_cost bigint;
begin
  -- The wallet before the budget, the order compute_book takes them in: the other way round, two calls
  -- of one Owner (one booking, one settling) wait for each other. Only a call with a hold has a wallet to lock.
  perform 1 from companion_private.wallets w where w.owner_id = o and exists(select 1
    from companion_private.wallet_holds h where h.compute_tx = p_transaction and h.owner_id = o) for update;
  perform 1 from public.compute_transactions where id = p_transaction and owner_id = o
    and trigger_event_type in ('CHAT_MESSAGE', 'DIARY_ENTRY', 'COMMUNITY_POST', 'CHAT_MEMORY', 'COMPANION_LIFE') for update;
  if not found then raise exception using errcode='P0001', message='chat compute transaction not found'; end if;
  if (select status from public.compute_ledger_entries where transaction_id = p_transaction order by sequence desc limit 1) <> 'STARTED' then
    return jsonb_build_object('settled', false);
  end if;
  if p_cost_minor is null or not (p_cost_minor >= 0 and p_cost_minor <= 1000000000) then
    raise exception using errcode='22023', message='invalid compute settlement';
  end if;
  -- The ledger, the day's budget and the wallet count whole cents; most calls cost a fraction of one.
  -- The server sends the real cost, and what is below a cent stays with this Owner until it adds up:
  -- the cents booked are what was spent, and a cheap call does not take a whole cent each time.
  if p_ok then
    insert into companion_private.cost_carry as k (owner_id, minor) values (o, p_cost_minor)
      on conflict (owner_id) do update set minor = k.minor + excluded.minor returning k.minor into v_due;
    v_cost := floor(v_due);
    update companion_private.cost_carry set minor = v_due - v_cost where owner_id = o;
  else
    v_cost := ceil(p_cost_minor);
  end if;
  perform companion_private.settle_compute_transaction(o, p_transaction, p_input_tokens, p_output_tokens, v_cost,
    case when p_ok then 'SUCCEEDED' else 'FAILED' end, case when p_ok then null else 'PROVIDER_ERROR' end, null, case when p_cached_tokens >= 0 then least(p_cached_tokens, p_input_tokens) end);
  perform companion_private.wallet_close(p_transaction, case when p_ok then v_cost end);
  return jsonb_build_object('settled', true);
end $function$
;
-- called by: companion_api
