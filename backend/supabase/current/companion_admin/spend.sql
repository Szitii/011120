CREATE OR REPLACE FUNCTION companion_admin.spend(p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
  with last_ones as (
    select u.* from public.compute_ledger_entries u
    where u.entry_type in ('SETTLEMENT', 'RECONCILIATION')
      and u.created_at >= p_from::timestamp at time zone 'UTC'
      and u.created_at < (p_to + 1)::timestamp at time zone 'UTC'
      and not exists(select 1 from public.compute_ledger_entries y where y.transaction_id = u.transaction_id
        and y.sequence > u.sequence and y.entry_type in ('SETTLEMENT', 'RECONCILIATION'))),
  entries as (
    select (u.created_at at time zone 'UTC')::date as day, t.provider_id, t.provider_model, t.companion_id, t.owner_id, t.currency,
      1 as calls, (u.status <> 'SUCCEEDED')::int as failed, u.input_tokens, u.output_tokens, u.cached_input_tokens,
      u.actual_cost_minor + coalesce(r.cost, 0) - case when u.entry_type = 'RECONCILIATION' then u.cost_delta_minor else 0 end as cost
    from last_ones u join public.compute_transactions t on t.id = u.transaction_id
      left join (select x.transaction_id, sum(x.cost_delta_minor) as cost from public.compute_ledger_entries x
        where x.entry_type = 'RECONCILIATION' group by x.transaction_id) r on r.transaction_id = u.transaction_id)
  select jsonb_build_object(
    'from', p_from, 'to', p_to,
    'totals', coalesce((select jsonb_agg(jsonb_build_object('currency', x.currency, 'calls', x.calls, 'costMinor', x.cost)
        order by x.currency)
      from (select currency, sum(calls) as calls, sum(cost) as cost from entries group by currency) x), '[]'),
    'byDay', coalesce((select jsonb_agg(jsonb_build_object('day', x.day, 'provider', x.provider_id, 'model', x.provider_model,
        'currency', x.currency, 'calls', x.calls, 'failed', x.failed, 'inputTokens', x.input_tokens,
        'outputTokens', x.output_tokens, 'cachedTokens', x.cached, 'cacheKnownTokens', x.known, 'costMinor', x.cost) order by x.day desc, x.cost desc, x.provider_id, x.provider_model)
      from (select day, provider_id, provider_model, currency, sum(calls) as calls, sum(failed) as failed,
          sum(input_tokens) as input_tokens, sum(output_tokens) as output_tokens, sum(cost) as cost,
          coalesce(sum(cached_input_tokens), 0) as cached, coalesce(sum(input_tokens) filter (where cached_input_tokens is not null), 0) as known
        from entries group by day, provider_id, provider_model, currency) x), '[]'),
    'byCompanion', coalesce((select jsonb_agg(jsonb_build_object('companionId', x.companion_id, 'ownerId', x.owner_id,
        'displayName', (select i.display_name from public.companions c
          join public.companion_identities i on i.id = c.current_identity_version_id where c.id = x.companion_id
            and not companion_private.data_hidden(x.owner_id)),
        'currency', x.currency, 'calls', x.calls, 'costMinor', x.cost) order by x.cost desc, x.companion_id)
      from (select companion_id, owner_id, currency, sum(calls) as calls, sum(cost) as cost
        from entries group by companion_id, owner_id, currency order by sum(cost) desc, companion_id limit 20) x), '[]')));
end $function$
;
-- called by: companion_admin
