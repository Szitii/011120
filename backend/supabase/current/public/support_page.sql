CREATE OR REPLACE FUNCTION public.support_page(p_before_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.feedback_owner(); items jsonb; n integer; last_item jsonb;
begin
  if (p_before_at is null) <> (p_before_id is null) then raise exception using errcode='22023', message='invalid cursor'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'kind', q.kind, 'body', q.body, 'createdAt', q.created_at)
      order by q.created_at desc, q.id desc), '[]') into items
  from (select * from (
      select m.id, m.author as kind, m.body, m.created_at from companion_private.feedback_messages m
        join companion_private.feedback f on f.id = m.feedback_id where f.owner_id = o
      union all
      select a.id, 'ANNOUNCEMENT', a.body, a.created_at from companion_private.announcements a where companion_private.announcement_live(a)) x
    where p_before_at is null or (x.created_at, x.id) < (p_before_at, p_before_id)
    order by x.created_at desc, x.id desc limit 31) q;
  n := jsonb_array_length(items);
  if n > 30 then items := items - 30; end if;
  last_item := items->(jsonb_array_length(items) - 1);
  return jsonb_build_object('items', items, 'unread', companion_private.support_unread(o),
    'nextCursor', case when n > 30 then to_char((last_item->>'createdAt')::timestamptz at time zone 'UTC',
      'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') || '|' || (last_item->>'id') end);
end $function$
;
-- called by: companion_api
