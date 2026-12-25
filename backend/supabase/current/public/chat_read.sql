CREATE OR REPLACE FUNCTION public.chat_read(p_chat uuid, p_before_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c companion_private.chats%rowtype; items jsonb; n integer; last_item jsonb;
begin
  if (p_before_at is null) <> (p_before_id is null) then raise exception using errcode='22023', message='invalid cursor'; end if;
  select * into c from companion_private.chats where id = p_chat and owner_id = companion_private.chat_owner();
  if not found then raise exception using errcode='P0001', message='chat not found'; end if;
  select coalesce(jsonb_agg(companion_private.chat_message_json(q.x) order by (q.x).shown_at desc, (q.x).id desc), '[]') into items
  from (select x from companion_private.chat_messages x
    where x.chat_id = c.id and x.status in ('SENT', 'FAILED', 'BLOCKED', 'RECALLED') and x.shown_at <= now()
      and (p_before_at is null or (x.shown_at, x.id) < (p_before_at, p_before_id))
    order by x.shown_at desc, x.id desc limit 31) q;
  n := jsonb_array_length(items);
  if n > 30 then items := items - 30; end if;
  last_item := items->(jsonb_array_length(items) - 1);
  return jsonb_build_object('chat', companion_private.chat_json(c), 'items', items,
    'nextCursor', case when n > 30 then to_char((last_item->>'sentAt')::timestamptz at time zone 'UTC',
      'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') || '|' || (last_item->>'id') end);
end $function$
;
-- called by: companion_api
