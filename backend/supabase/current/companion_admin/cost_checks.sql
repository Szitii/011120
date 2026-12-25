CREATE OR REPLACE FUNCTION companion_admin.cost_checks(p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_from date := date_trunc('month', p_month)::date;
  v_to date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  t0 timestamptz := v_from::timestamp at time zone 'UTC';
  t1 timestamptz := (v_to + 1)::timestamp at time zone 'UTC';
  p companion_private.voice_prices%rowtype;
begin
  select * into p from companion_private.voice_prices;
  return jsonb_build_object(
    'storage', (select jsonb_build_object('files', count(*), 'bytes', coalesce(sum((o.metadata->>'size')::bigint), 0))
      from storage.objects o where o.bucket_id = 'media'),
    'byOwner', coalesce((select jsonb_agg(jsonb_build_object('ownerId', q.owner_id, 'displayName', case when not companion_private.data_hidden(q.owner_id) then o.display_name end,
        'modelCents', q.model_cents, 'modelCalls', q.calls, 'hearSeconds', round(q.hear_ms / 1000.0), 'speakPoints', q.points,
        'cents', q.cents) order by q.cents desc, q.owner_id)
      from (
        select u.owner_id, sum(u.model_cents) as model_cents, sum(u.calls) as calls, sum(u.hear_ms) as hear_ms, sum(u.points) as points,
          sum(u.model_cents) + sum(u.hear_ms) / 3600000.0 * p.hear_cents_per_hour + sum(u.points) / 1000000.0 * p.speak_cents_per_million as cents
        from (
          -- Model calls, read the way companion_admin.spend reads the ledger (USD only, like the page).
          select t.owner_id, u.actual_cost_minor + coalesce(r.cost, 0) - case when u.entry_type = 'RECONCILIATION' then u.cost_delta_minor else 0 end as model_cents,
            1 as calls, 0::bigint as hear_ms, 0::bigint as points
          from public.compute_ledger_entries u join public.compute_transactions t on t.id = u.transaction_id
            left join (select x.transaction_id, sum(x.cost_delta_minor) as cost from public.compute_ledger_entries x
              where x.entry_type = 'RECONCILIATION' group by x.transaction_id) r on r.transaction_id = u.transaction_id
          where t.currency = 'USD' and u.entry_type in ('SETTLEMENT', 'RECONCILIATION') and u.created_at >= t0 and u.created_at < t1
            and not exists(select 1 from public.compute_ledger_entries y where y.transaction_id = u.transaction_id
              and y.sequence > u.sequence and y.entry_type in ('SETTLEMENT', 'RECONCILIATION'))
          union all
          select v.owner_id, 0, 0, case when v.kind = 'HEAR' then v.amount else 0 end, case when v.kind = 'SPEAK' then v.amount else 0 end
          from companion_private.voice_usage v where v.created_at >= t0 and v.created_at < t1) u
        group by u.owner_id order by 6 desc, u.owner_id limit 20) q
      left join public.owners o on o.id = q.owner_id), '[]'),
    'wallets', (select jsonb_build_object('checked', count(*),
        'mismatched', coalesce(jsonb_agg(jsonb_build_object('ownerId', w.owner_id, 'freeCredits', w.free_credits, 'paidCredits', w.paid_credits, 'owedCredits', w.owed_credits,
            'ledgerFree', coalesce(l.free, 0), 'ledgerPaid', coalesce(l.paid, 0), 'ledgerOwed', coalesce(l.owed, 0)) order by w.owner_id)
          filter (where w.free_credits <> coalesce(l.free, 0) or w.paid_credits <> coalesce(l.paid, 0) or w.owed_credits <> coalesce(l.owed, 0)), '[]'))
      from companion_private.wallets w
      left join (select owner_id, sum(delta_free) as free, sum(delta_paid) as paid, sum(delta_owed) as owed from companion_private.wallet_entries group by owner_id) l
        on l.owner_id = w.owner_id));
end $function$
;
-- called by: companion_admin
