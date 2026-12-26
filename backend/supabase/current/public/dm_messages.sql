CREATE OR REPLACE FUNCTION public.dm_messages(p_conversation uuid, p_before_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me uuid := companion_private.dm_me(); c companion_private.dm_conversations%rowtype; items jsonb; n integer;
begin
  if (p_before_at is null) <> (p_before_id is null) then raise exception using errcode='22023', message='invalid cursor'; end if;
  select x.* into c from companion_private.dm_conversations x
    join companion_private.dm_members mm on mm.conversation_id = x.id and mm.actor_id = me where x.id = p_conversation;
  if not found then raise exception using errcode='P0001', message='conversation not found'; end if;
  select coalesce(jsonb_agg(companion_private.dm_message_json(q.m, me) order by (q.m).created_at desc, (q.m).id desc), '[]'), count(*)
    into items, n
    from (select m from companion_private.dm_messages m where m.conversation_id = c.id
      and (p_before_at is null or (m.created_at, m.id) < (p_before_at, p_before_id))
      order by m.created_at desc, m.id desc limit 31) q;
  if n > 30 then items := items - 30; end if;
  return jsonb_build_object('conversation', companion_private.dm_conversation_json(c, me), 'items', items,
    'next', case when n > 30 then jsonb_build_object('at', items->29->'sentAt', 'id', items->29->'id') end);
end $function$
;
-- called by: companion_api
