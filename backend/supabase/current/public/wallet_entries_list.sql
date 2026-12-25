CREATE OR REPLACE FUNCTION public.wallet_entries_list(p_before timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with page as (
    select e.id, e.created_at, e.kind, e.purpose, e.companion_id, r.id as released,
      e.delta_free + e.delta_paid - e.delta_owed + coalesce(r.delta_free + r.delta_paid, 0) as credits
    from (select companion_private.chat_owner() as id) o
    join companion_private.wallet_entries e on e.owner_id = o.id and e.kind <> 'RELEASE'
    left join companion_private.wallet_entries r on e.kind = 'HOLD' and r.owner_id = e.owner_id and r.kind = 'RELEASE' and r.request_id = e.request_id
    where (p_before is null or e.created_at < p_before)
      and (r.id is null or e.delta_free + e.delta_paid + r.delta_free + r.delta_paid <> 0)
      and (e.kind <> 'REFUND' or e.delta_free + e.delta_paid <> e.delta_owed)
    order by e.created_at desc fetch first 30 rows with ties)
  select jsonb_build_object(
    'items', coalesce(jsonb_agg(jsonb_build_object('at', p.created_at, 'kind', case p.kind when 'HOLD' then 'USE' else p.kind end,
        'purpose', p.purpose, 'credits', p.credits, 'running', p.kind = 'HOLD' and p.released is null,
        'companion', (select companion_private.chat_companion_json(c.id) from public.companions c where c.id = p.companion_id and c.status <> 'DELETED'))
      order by p.created_at desc, p.id desc), '[]'),
    'nextCursor', case when count(*) >= 30 then to_char(min(p.created_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') end)
  from page p
$function$
;
-- called by: companion_api
