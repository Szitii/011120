CREATE OR REPLACE FUNCTION companion_admin.costs(p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_from date := date_trunc('month', p_month)::date;
  v_to date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  p companion_private.voice_prices%rowtype;
  v_models jsonb;
  v_days jsonb;
  v_model_cents numeric; v_points bigint; v_fixed bigint;
begin
  select * into p from companion_private.voice_prices;
  v_models := companion_admin.spend(v_from, v_to);
  with model as (
    select (d->>'day')::date as day, sum((d->>'costMinor')::numeric) as cents, sum((d->>'calls')::bigint) as calls
    from jsonb_array_elements(v_models->'byDay') d where d->>'currency' = 'USD' group by 1),
  voice as (
    select (created_at at time zone 'UTC')::date as day,
      sum(amount) filter (where kind = 'HEAR') as hear_ms, count(*) filter (where kind = 'HEAR') as hears,
      sum(amount) filter (where kind = 'SPEAK') as points, count(*) filter (where kind = 'SPEAK' and not sample) as speaks
    from companion_private.voice_usage
    where created_at >= v_from::timestamp at time zone 'UTC' and created_at < (v_to + 1)::timestamp at time zone 'UTC'
    group by 1)
  select coalesce(jsonb_agg(jsonb_build_object('day', x.day,
      'modelCents', coalesce(m.cents, 0), 'modelCalls', coalesce(m.calls, 0),
      'hearSeconds', round(coalesce(v.hear_ms, 0) / 1000.0), 'hears', coalesce(v.hears, 0),
      'hearCents', coalesce(v.hear_ms, 0) / 3600000.0 * p.hear_cents_per_hour,
      'speakPoints', coalesce(v.points, 0), 'speaks', coalesce(v.speaks, 0)) order by x.day desc), '[]')
    into v_days
  from (select day from model union select day from voice) x
  left join model m on m.day = x.day left join voice v on v.day = x.day;

  select coalesce(sum((d->>'modelCents')::numeric), 0), coalesce(sum((d->>'speakPoints')::bigint), 0)
    into v_model_cents, v_points from jsonb_array_elements(v_days) d;
  select coalesce(sum(cents_per_month), 0) into v_fixed from companion_private.fixed_costs;

  return jsonb_build_object(
    'month', to_char(v_from, 'YYYY-MM'), 'from', v_from, 'to', v_to,
    'totals', jsonb_build_object(
      'modelCents', v_model_cents,
      'hearCents', (select coalesce(sum((d->>'hearCents')::numeric), 0) from jsonb_array_elements(v_days) d),
      'speakPoints', v_points,
      'speakOverCents', greatest(v_points - p.plan_points, 0) / 1000000.0 * p.speak_cents_per_million,
      'fixedCents', v_fixed),
    'prices', jsonb_build_object('planPoints', p.plan_points, 'speakCentsPerMillion', p.speak_cents_per_million,
      'hearCentsPerHour', p.hear_cents_per_hour, 'updatedAt', p.updated_at),
    'fixed', coalesce((select jsonb_agg(jsonb_build_object('item', f.item, 'cents', f.cents_per_month, 'note', f.note,
        'updatedAt', f.updated_at) order by f.cents_per_month desc, f.item) from companion_private.fixed_costs f), '[]'),
    'days', v_days,
    'models', v_models);
end $function$
;
-- called by: companion_admin
