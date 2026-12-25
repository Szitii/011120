CREATE OR REPLACE FUNCTION companion_private.chat_json(c companion_private.chats)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id', c.id, 'title', c.title, 'direct', c.direct_companion_id is not null,
    'members', companion_private.chat_members_json(c.id),
    'lastMessage', (select companion_private.chat_message_json(x) from companion_private.chat_messages x
      where x.chat_id = c.id and x.status in ('SENT', 'FAILED', 'BLOCKED', 'RECALLED') and x.shown_at <= now()
      order by x.shown_at desc, x.id desc limit 1),
    'unreadCount', companion_private.chat_unread(c),
    'readUpTo', (select r.read_id from companion_private.chat_reads r where r.chat_id = c.id and r.owner_id = c.owner_id),
    'activeAt', c.active_at) || companion_private.chat_progress(c)
$function$
;
-- called by: nobody but other functions
