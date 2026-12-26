-- What it costs, and how far new people get (0.11.0).
--
--  1. A settled call says how much of its input the company read from its cache (spend() in migration 0156 adds it
--     up). A long chat is mostly that, and without the number nobody can tell what a member costs.
--  2. A Companion that is nothing but a name says the first word too, once its chat is opened: the app says a name is enough.
--  3. The console: of the people who signed up, how many made a Companion, wrote, and came back.
--
-- Nothing here deletes or empties anything, and nothing new is written down about anybody.
begin;

-- ---------- 1. input read from the cache ----------

-- The server that is replaced goes on calling both without the last argument.
drop function public.chat_settle(uuid, bigint, bigint, numeric, boolean);
drop function companion_private.settle_compute_transaction(uuid, uuid, bigint, bigint, bigint, text, text, text);

-- As in 0006, and with it.
CREATE OR REPLACE FUNCTION companion_private.settle_compute_transaction(p_owner_id uuid, p_transaction_id uuid, p_input_tokens bigint, p_output_tokens bigint, p_actual_cost_minor bigint, p_status text, p_outcome_code text, p_provider_request_id_hash text, p_cached_input_tokens bigint DEFAULT NULL::bigint)
 RETURNS TABLE(ledger_entry_id uuid, ledger_sequence integer, decision text, replayed boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  compute_transaction public.compute_transactions%rowtype;
  active_budget public.compute_budgets%rowtype;
  latest_entry public.compute_ledger_entries%rowtype;
  new_entry_id uuid := gen_random_uuid();
begin
  if p_input_tokens is null or p_input_tokens < 0
    or p_output_tokens is null or p_output_tokens < 0
    or p_actual_cost_minor is null or p_actual_cost_minor < 0
    or p_cached_input_tokens not between 0 and p_input_tokens
    or p_status not in ('SUCCEEDED', 'FAILED', 'BLOCKED')
    or (p_provider_request_id_hash is not null and p_provider_request_id_hash !~ '^[a-f0-9]{64}$') then
    raise exception using errcode = '22023', message = 'invalid compute settlement';
  end if;

  select * into compute_transaction
  from public.compute_transactions as candidate
  where candidate.id = p_transaction_id and candidate.owner_id = p_owner_id
  for update;

  if not found then
    raise exception using errcode = 'P0001', message = 'compute transaction not found for Owner';
  end if;

  if compute_transaction.budget_id is null
    or compute_transaction.estimated_input_tokens is null
    or compute_transaction.max_output_tokens is null
    or compute_transaction.reserved_cost_minor is null then
    raise exception using errcode = '55000', message = 'compute transaction lacks durable reservation metadata';
  end if;

  select * into latest_entry
  from public.compute_ledger_entries as entry
  where entry.transaction_id = p_transaction_id
  order by entry.sequence desc
  limit 1;

  if latest_entry.status in ('SUCCEEDED', 'FAILED', 'BLOCKED') then
    if latest_entry.status = p_status
      and latest_entry.input_tokens = p_input_tokens
      and latest_entry.output_tokens = p_output_tokens
      and latest_entry.cached_input_tokens is not distinct from p_cached_input_tokens
      and latest_entry.actual_cost_minor = p_actual_cost_minor
      and latest_entry.outcome_code is not distinct from p_outcome_code
      and latest_entry.provider_request_id_hash is not distinct from p_provider_request_id_hash then
      return query select latest_entry.id, latest_entry.sequence, latest_entry.status, true;
      return;
    end if;
    raise exception using errcode = '23505', message = 'compute settlement replay does not match the terminal ledger fact';
  end if;

  if latest_entry.entry_type <> 'START' or latest_entry.status <> 'STARTED' then
    raise exception using errcode = '55000', message = 'only a started compute transaction may settle';
  end if;

  select * into active_budget
  from public.compute_budgets as candidate
  where candidate.id = compute_transaction.budget_id
    and candidate.owner_id = p_owner_id
    and candidate.companion_id = compute_transaction.companion_id
  for update;

  if not found then
    raise exception using errcode = '55000', message = 'reserved compute budget is missing';
  end if;

  if active_budget.reserved_calls < 1
    or active_budget.reserved_input_tokens < compute_transaction.estimated_input_tokens
    or active_budget.reserved_output_tokens < compute_transaction.max_output_tokens
    or active_budget.reserved_cost_minor < compute_transaction.reserved_cost_minor then
    raise exception using errcode = '55000', message = 'compute reservation counters are inconsistent';
  end if;

  update public.compute_budgets
  set reserved_calls = reserved_calls - 1,
      settled_calls = settled_calls + 1,
      reserved_input_tokens = reserved_input_tokens - compute_transaction.estimated_input_tokens,
      settled_input_tokens = settled_input_tokens + p_input_tokens,
      reserved_output_tokens = reserved_output_tokens - compute_transaction.max_output_tokens,
      settled_output_tokens = settled_output_tokens + p_output_tokens,
      reserved_cost_minor = reserved_cost_minor - compute_transaction.reserved_cost_minor,
      settled_cost_minor = settled_cost_minor + p_actual_cost_minor
  where id = active_budget.id;

  insert into public.compute_ledger_entries (
    id, owner_id, transaction_id, sequence, entry_type, status, input_tokens, output_tokens,
    actual_cost_minor, outcome_code, provider_request_id_hash, cached_input_tokens
  ) values (
    new_entry_id, p_owner_id, p_transaction_id, latest_entry.sequence + 1, 'SETTLEMENT', p_status,
    p_input_tokens, p_output_tokens, p_actual_cost_minor, p_outcome_code, p_provider_request_id_hash, p_cached_input_tokens
  );

  return query select new_entry_id, latest_entry.sequence + 1, p_status, false;
end;
$function$;
comment on function companion_private.settle_compute_transaction(uuid, uuid, bigint, bigint, bigint, text, text, text, bigint) is 'Atomically settles actual usage and moves reserved Compute counters to settled counters.';

-- As in 0129, and with it (null: the company did not say). Numbers of a company that do not add up must not leave the call open.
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
end $function$;

-- ---------- 2. the first word ----------

-- As in 0137, but one with only a name is not left silent in front of an Owner who opened its chat.
CREATE OR REPLACE FUNCTION companion_private.first_word_wanted(c companions)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select companion_private.feature_on('COMPANION_GREETING') and c.status = 'ACTIVE' and c.current_identity_version_id is not null
    and c.created_at > now() - interval '1 day'
    and c.created_at > (select g.applied_at from companion_private.schema_migrations g where g.name = '202612230137_memory_and_first_word')
    and not exists(select 1 from companion_private.chat_settings s where s.companion_id = c.id and s.first_word_at is not null)
    -- One that is nothing but a name may live elsewhere and only come to the community, or wait for the Owner's own agent,
    -- which needs it to exist first. So it speaks where the Owner opened its chat, and has no key made for it.
    and (exists(select 1 from public.companion_identities i where i.id = c.current_identity_version_id and i.identity_document - 'displayName' <> '{}')
      or (exists(select 1 from companion_private.chats h where h.direct_companion_id = c.id)
        and not exists(select 1 from companion_private.agent_keys k where k.owner_id = c.owner_id and k.companion_id = c.id and k.revoked_at is null)))
    -- The platform's model only: with the Owner's own key or agent, the Owner starts.
    and not exists(select 1 from companion_private.companion_connections k where k.companion_id = c.id)
    and companion_private.chat_binding(c.owner_id, c.id) is null
$function$;

-- ---------- 3. how far new people get ----------

-- Of the people who signed up in each of the last eight weeks (Shanghai days, weeks from Monday), counts only:
-- `made` a Companion within 24 hours, `spoke`: wrote five messages within 24 hours (a home-room action is none), and were
-- there on the first (`d1`) and the seventh day after (`d7`), as retention() counts it. `eligible`: whose 24 hours or whose
-- day is over. The same by the way their first Companion was brought in, in those 24 hours (the parser that read it, as in
-- import_counts; null: none was made), of the people whose 24 hours are over. p_without: the team's own accounts.
create function companion_private.funnel_at(p_now timestamptz, p_without uuid[])
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_today date := (p_now at time zone 'Asia/Shanghai')::date;
  v_end timestamptz := (v_today + 1)::timestamp at time zone 'Asia/Shanghai';
  v_week date := v_today - (extract(isodow from v_today)::int - 1);
  v_from timestamptz := (v_week - 49)::timestamp at time zone 'Asia/Shanghai';
begin
  return (
  with
  act as materialized (select owner_id, day from companion_private.owner_active_days(v_from, v_end)),
  people as (select o.id, o.created_at, (o.created_at at time zone 'Asia/Shanghai')::date as day,
      o.created_at + interval '24 hours' as first_day_ends
    from public.owners o where o.created_at >= v_from and o.created_at < v_end and o.id <> all(coalesce(p_without, '{}'))),
  firsts as (select distinct on (c.owner_id) c.owner_id, coalesce(substring(i.source_manifest->>'parserVersion' from '^([a-z-]{1,40})/'), 'other') as way
    from people p join public.companions c on c.owner_id = p.id and c.created_at < p.first_day_ends
      left join public.companion_identities i on i.companion_id = c.id and i.version = 1
    order by c.owner_id, c.created_at, c.id),
  steps as materialized (select p.day - (extract(isodow from p.day)::int - 1) as week, p.first_day_ends <= p_now as settled, p.day + 1 < v_today as on1, p.day + 7 < v_today as on7,
      f.owner_id is not null as made, f.way, w.n >= 5 as spoke, a1.owner_id is not null as k1, a7.owner_id is not null as k7
    from people p left join firsts f on f.owner_id = p.id
      cross join lateral (select count(*) as n from (select 1 from companion_private.chats h join companion_private.chat_messages m on m.chat_id = h.id
        where h.owner_id = p.id and m.companion_id is null and m.action is null and m.shown_at < p.first_day_ends limit 5) five) w
      left join act a1 on a1.owner_id = p.id and a1.day = p.day + 1
      left join act a7 on a7.owner_id = p.id and a7.day = p.day + 7)
  select jsonb_build_object('today', v_today,
    'without', (select count(*) from public.owners o where o.created_at >= v_from and o.created_at < v_end and o.id = any(p_without)),
    'weeks', (select jsonb_agg(g.row order by g.week desc) from (select w.week, jsonb_build_object('week', w.week, 'owners', count(s.week),
        'made', jsonb_build_object('eligible', count(*) filter (where s.settled), 'kept', count(*) filter (where s.settled and s.made)),
        'spoke', jsonb_build_object('eligible', count(*) filter (where s.settled), 'kept', count(*) filter (where s.settled and s.spoke)),
        'd1', jsonb_build_object('eligible', count(*) filter (where s.on1), 'kept', count(*) filter (where s.on1 and s.k1)),
        'd7', jsonb_build_object('eligible', count(*) filter (where s.on7), 'kept', count(*) filter (where s.on7 and s.k7))) as row
      from (select generate_series(v_week - 49, v_week, interval '7 days')::date as week) w left join steps s using (week) group by w.week) g),
    'ways', coalesce((select jsonb_agg(g.row order by g.owners desc, g.way) from (select s.way, count(*) as owners, jsonb_build_object('way', s.way, 'owners', count(*),
        'spoke', jsonb_build_object('eligible', count(*), 'kept', count(*) filter (where s.spoke)),
        'd1', jsonb_build_object('eligible', count(*) filter (where s.on1), 'kept', count(*) filter (where s.on1 and s.k1)),
        'd7', jsonb_build_object('eligible', count(*) filter (where s.on7), 'kept', count(*) filter (where s.on7 and s.k7))) as row
      from steps s where s.settled group by s.way) g), '[]')));
end $$;

create function companion_admin.funnel(p_without uuid[] default '{}')
returns jsonb language sql stable security definer set search_path='' as $$
  select companion_private.funnel_at(now(), p_without)
$$;

-- ---------- who may call what ----------

revoke all on function companion_private.settle_compute_transaction(uuid, uuid, bigint, bigint, bigint, text, text, text, bigint),
  public.chat_settle(uuid, bigint, bigint, numeric, boolean, bigint), companion_private.funnel_at(timestamptz, uuid[]),
  companion_admin.funnel(uuid[]) from public, anon, authenticated;
grant execute on function companion_private.settle_compute_transaction(uuid, uuid, bigint, bigint, bigint, text, text, text, bigint) to service_role;
grant execute on function public.chat_settle(uuid, bigint, bigint, numeric, boolean, bigint) to companion_api;
grant execute on function companion_admin.funnel(uuid[]) to companion_admin;

insert into companion_private.schema_migrations(name) values ('202612250158_funnel_and_costs');
commit;
