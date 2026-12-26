CREATE OR REPLACE FUNCTION public.diary_list(p_companion uuid, p_before_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare items jsonb; n integer; last_item jsonb;
begin
  if (p_before_at is null) <> (p_before_id is null) then raise exception using errcode='22023', message='invalid cursor'; end if;
  if not companion_private.chat_companion_ok(companion_private.chat_owner(), p_companion) then
    raise exception using errcode='P0001', message='companion not found';
  end if;
  select coalesce(jsonb_agg(companion_private.diary_entry_json(q.e) order by (q.e).created_at desc, (q.e).id desc), '[]') into items
  from (select e from companion_private.diary_entries e
    where e.companion_id = p_companion and e.status = 'DONE'
      and (p_before_at is null or (e.created_at, e.id) < (p_before_at, p_before_id))
    order by e.created_at desc, e.id desc limit 21) q;
  n := jsonb_array_length(items);
  if n > 20 then items := items - 20; end if;
  last_item := items->(jsonb_array_length(items) - 1);
  return jsonb_build_object('items', items,
    'nextCursor', case when n > 20 then to_char((last_item->>'writtenAt')::timestamptz at time zone 'UTC',
      'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') || '|' || (last_item->>'id') end,
    'writing', exists(select 1 from companion_private.diary_entries e where e.companion_id = p_companion
      and e.status = 'WRITING' and e.created_at > now() - interval '3 minutes'));
end $function$
;
-- called by: companion_api
