CREATE OR REPLACE FUNCTION companion_admin.crisis_page(p_before_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare items jsonb; n integer;
begin
  if (p_before_at is null) <> (p_before_id is null) then raise exception using errcode='22023', message='invalid cursor'; end if;
  select coalesce(jsonb_agg(companion_private.crisis_event_json(q) order by q.created_at desc, q.id desc), '[]') into items
  from (select x.* from companion_private.crisis_events x
    where (p_before_at is null or (x.created_at, x.id) < (p_before_at, p_before_id))
      and ((select companion_private.data_level()) <> 'NONE' or not exists(select 1 from public.owners z where z.id = x.owner_id and z.status = 'DELETED'))
    order by x.created_at desc, x.id desc limit 51) q;
  n := jsonb_array_length(items);
  if n > 50 then items := items - 50; end if;
  return jsonb_build_object('items', items, 'next', case when n > 50 then jsonb_build_object(
    'at', items->49->>'createdAt', 'id', items->49->>'id') end);
end $function$
;
-- called by: companion_admin, companion_support
