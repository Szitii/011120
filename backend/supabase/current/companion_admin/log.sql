CREATE OR REPLACE FUNCTION companion_admin.log(p_before bigint DEFAULT NULL::bigint, p_owner uuid DEFAULT NULL::uuid, p_operator text DEFAULT NULL::text, p_action text DEFAULT NULL::text, p_without text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with recursive who(operator) as (
    (select l.operator from companion_private.admin_log l order by l.operator limit 1)
    union all
    select (select l.operator from companion_private.admin_log l where l.operator > w.operator order by l.operator limit 1) from who w where w.operator is not null)
  select jsonb_build_object('items', coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'operator', q.operator, 'action', q.action, 'targetType', q.target_type,
        'targetId', q.target_id, 'ownerId', q.owner_id, 'reason', q.reason,
        'detail', case when companion_private.data_hidden(q.owner_id) then q.detail - '{body,title,summary,from,to}'::text[] else q.detail end,
        'createdAt', q.created_at) order by q.id desc) filter (where q.n <= 50), '[]'),
    'next', case when count(*) > 50 then min(q.id) filter (where q.n = 50) end,
    'operators', (select coalesce(jsonb_agg(w.operator order by w.operator), '[]') from who w where w.operator is not null))
  from (
    select l.*, row_number() over (order by l.id desc) as n from (
      select x.* from companion_private.admin_log x
      where (p_before is null or x.id < p_before) and (p_owner is null or x.owner_id = p_owner)
        and (p_operator is null or x.operator = p_operator) and (p_action is null or x.action = p_action)
        and (p_without is null or x.action <> p_without)
      order by x.id desc limit 51) l) q
$function$
;
-- called by: companion_admin
