CREATE OR REPLACE FUNCTION public.account_purge_due(p_limit integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(q.id order by q.n), '[]') from (
    select o.id, row_number() over (order by p.started_at nulls last, p.approved_at, o.id) as n
    from public.owners o join companion_private.account_purges p on p.owner_id = o.id
    where o.status = 'DELETED' and p.finished_at is null
    order by n limit greatest(1, least(p_limit, 100))) q
$function$
;
-- called by: companion_api
