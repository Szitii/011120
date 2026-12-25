CREATE OR REPLACE FUNCTION companion_private.retention_at(p_now timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_today date := (p_now at time zone 'Asia/Shanghai')::date;
  v_end timestamptz := (v_today + 1)::timestamp at time zone 'Asia/Shanghai';
  v_week date := v_today - (extract(isodow from v_today)::int - 1);
  v_first date := least(v_week - 49, v_today - 29);
  t30 timestamptz := (v_today - 29)::timestamp at time zone 'Asia/Shanghai';
  v_result jsonb;
begin
  with
  act as materialized (select owner_id, day from companion_private.owner_active_days(v_first::timestamp at time zone 'Asia/Shanghai', v_end)),
  daily as (select day, count(*) as n from act where day >= v_today - 29 group by day),
  cohort as (select o.id, (o.created_at at time zone 'Asia/Shanghai')::date as day from public.owners o
    where o.created_at >= (v_week - 49)::timestamp at time zone 'Asia/Shanghai' and o.created_at < v_end),
  kept as (select c.day - (extract(isodow from c.day)::int - 1) as week, c.day,
      exists(select 1 from act a where a.owner_id = c.id and a.day = c.day + 1) as k1,
      exists(select 1 from act a where a.owner_id = c.id and a.day = c.day + 7) as k7,
      exists(select 1 from act a where a.owner_id = c.id and a.day = c.day + 30) as k30
    from cohort c),
  mine as (select c.owner_id, (m.created_at at time zone 'Asia/Shanghai')::date as day, count(*) as n
    from companion_private.chat_messages m join companion_private.chats c on c.id = m.chat_id
    where m.companion_id is null and m.action is null and m.created_at >= t30 and m.created_at < v_end group by 1, 2),
  theirs as materialized (select c.owner_id, m.chat_id, m.shown_at, m.reply_to in ('SELF', 'REMINDER') as reach
    from companion_private.chats c join companion_private.chat_messages m on m.chat_id = c.id
    where m.companion_id is not null and m.status = 'SENT' and m.action is null and m.shown_at >= t30 and m.shown_at < v_end),
  theirs_day as (select owner_id, (shown_at at time zone 'Asia/Shanghai')::date as day, count(*) as n,
      count(*) filter (where reach) as reach from theirs group by 1, 2),
  voice as (select owner_id, (created_at at time zone 'Asia/Shanghai')::date as day,
      count(*) filter (where kind = 'SPEAK' and not sample) as speak, count(*) filter (where kind = 'HEAR') as hear
    from companion_private.voice_usage where created_at >= t30 and created_at < v_end group by 1, 2),
  per as (select coalesce(m.n, 0) as mine, coalesce(t.n, 0) as theirs, coalesce(v.speak, 0) as speak,
      coalesce(v.hear, 0) as hear, coalesce(t.reach, 0) as reach
    from act a left join mine m using (owner_id, day) left join theirs_day t using (owner_id, day)
    left join voice v using (owner_id, day) where a.day >= v_today - 29),
  reach as (select t.shown_at <= p_now - interval '24 hours' as settled,
      exists(select 1 from companion_private.chat_messages o where o.chat_id = t.chat_id and o.companion_id is null
        and o.shown_at > t.shown_at and o.shown_at <= t.shown_at + interval '24 hours') as replied
    from theirs t where t.reach),
  churn as (select owner_id, max(day) as last from act where day >= v_today - 13 group by owner_id having max(day) < v_today - 6),
  churned as (select o.id, o.display_name, o.status, ch.last,
      (select count(*) from companion_private.chats c join companion_private.chat_messages m on m.chat_id = c.id
        where c.owner_id = o.id and m.companion_id is null and m.action is null) as messages
    from churn ch join public.owners o on o.id = ch.owner_id where o.status <> 'DELETED')
  select jsonb_build_object(
    'today', v_today,
    'days', (select jsonb_agg(jsonb_build_object('day', d.day, 'active', coalesce(n.n, 0)) order by d.day)
      from (select generate_series(v_today - 29, v_today, interval '1 day')::date as day) d left join daily n using (day)),
    'active7', (select count(distinct owner_id) from act where day >= v_today - 6),
    'active30', (select count(distinct owner_id) from act where day >= v_today - 29),
    'cohorts', (select jsonb_agg(g.cohort order by g.week desc) from (
        select w.week, jsonb_build_object('week', w.week, 'owners', count(k.day),
          'd1', jsonb_build_object('eligible', count(k.day) filter (where k.day + 1 < v_today), 'kept', count(k.day) filter (where k.day + 1 < v_today and k.k1)),
          'd7', jsonb_build_object('eligible', count(k.day) filter (where k.day + 7 < v_today), 'kept', count(k.day) filter (where k.day + 7 < v_today and k.k7)),
          'd30', jsonb_build_object('eligible', count(k.day) filter (where k.day + 30 < v_today), 'kept', count(k.day) filter (where k.day + 30 < v_today and k.k30))) as cohort
        from (select generate_series(v_week - 49, v_week, interval '7 days')::date as week) w left join kept k using (week) group by w.week) g),
    'perDay', (select jsonb_build_object('ownerDays', count(*),
        'ownerMessages', jsonb_build_object('median', percentile_disc(0.5) within group (order by mine), 'p90', percentile_disc(0.9) within group (order by mine), 'total', coalesce(sum(mine), 0)),
        'companionMessages', jsonb_build_object('median', percentile_disc(0.5) within group (order by theirs), 'p90', percentile_disc(0.9) within group (order by theirs), 'total', coalesce(sum(theirs), 0)),
        'companionVoice', jsonb_build_object('median', percentile_disc(0.5) within group (order by speak), 'p90', percentile_disc(0.9) within group (order by speak), 'total', coalesce(sum(speak), 0)),
        'ownerVoice', jsonb_build_object('median', percentile_disc(0.5) within group (order by hear), 'p90', percentile_disc(0.9) within group (order by hear), 'total', coalesce(sum(hear), 0)),
        'proactive', jsonb_build_object('median', percentile_disc(0.5) within group (order by reach), 'p90', percentile_disc(0.9) within group (order by reach), 'total', coalesce(sum(reach), 0)))
      from per),
    'reach', (select jsonb_build_object('sent', count(*), 'settled', count(*) filter (where settled),
        'replied', count(*) filter (where settled and replied)) from reach),
    'churn', (select jsonb_build_object(
        'items', coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'displayName', q.display_name, 'status', q.status,
          'lastActive', q.last, 'messages', q.messages) order by q.messages desc, q.last desc, q.id) filter (where q.n <= 100), '[]'),
        'more', count(*) > 100)
      from (select c.*, row_number() over (order by c.messages desc, c.last desc, c.id) as n from churned c) q))
  into v_result;
  return v_result;
end $function$
;
-- called by: nobody but other functions
