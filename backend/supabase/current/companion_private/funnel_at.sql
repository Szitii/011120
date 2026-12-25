CREATE OR REPLACE FUNCTION companion_private.funnel_at(p_now timestamp with time zone, p_without uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$
;
-- called by: nobody but other functions
