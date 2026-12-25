CREATE OR REPLACE FUNCTION companion_private.dm_conversation_json(c companion_private.dm_conversations, p_me uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id', c.id, 'other', companion_private.dm_person_json(mm.other_id),
    'state', companion_private.dm_state(c, p_me), 'requestedByMe', c.state <> 'OPEN' and c.started_by = p_me,
    'canSend', companion_private.dm_can_send(c, p_me),
    'blockedByMe', exists(select 1 from public.community_actors x join public.community_blocks k on k.actor_id = x.id
      join public.community_actors y on y.id = k.target_id where x.owner_id = (select owner_id from public.community_actors where id = p_me)
        and y.owner_id = (select owner_id from public.community_actors where id = mm.other_id)),
    'unread', (select count(*) from companion_private.dm_messages m where m.conversation_id = c.id and m.sender_id <> p_me
      and m.created_at > coalesce(mm.read_at, '-infinity')),
    'lastMessage', (select companion_private.dm_message_json(m, p_me) from companion_private.dm_messages m
      where m.conversation_id = c.id order by m.created_at desc, m.id desc limit 1),
    'createdAt', c.created_at, 'updatedAt', c.last_at)
  from companion_private.dm_members mm where mm.conversation_id = c.id and mm.actor_id = p_me
$function$
;
-- called by: nobody but other functions
