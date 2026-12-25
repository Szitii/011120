CREATE OR REPLACE FUNCTION companion_admin.chats(p_owner uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('items', coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title,
      'direct', c.direct_companion_id is not null, 'members', companion_private.chat_members_json(c.id),
      'createdAt', c.created_at, 'activeAt', c.active_at,
      'messages', (select count(*) from companion_private.chat_messages m where m.chat_id = c.id and m.status = 'SENT'))
    order by c.active_at desc, c.id desc), '[]'))
  from companion_private.chats c where c.owner_id = p_owner and not companion_private.data_hidden(p_owner)
$function$
;
-- called by: companion_admin, companion_support
