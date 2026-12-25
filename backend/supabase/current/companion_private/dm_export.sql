CREATE OR REPLACE FUNCTION companion_private.dm_export(p_owner uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'with', companion_private.dm_person_json(mm.other_id),
      'state', companion_private.dm_state(c, mm.actor_id), 'startedByMe', c.started_by = mm.actor_id, 'createdAt', c.created_at,
      'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'mine', m.sender_id = mm.actor_id, 'body', m.body,
          'share', case when m.share_kind is not null
            then jsonb_build_object('kind', m.share_kind, 'postId', m.share_post_id, 'commentId', m.share_comment_id) end,
          'sentAt', m.created_at) order by m.created_at, m.id)
        from companion_private.dm_messages m where m.conversation_id = c.id), '[]'))
    order by c.created_at, c.id), '[]')
  from companion_private.dm_members mm join companion_private.dm_conversations c on c.id = mm.conversation_id
  where mm.actor_id = companion_private.owner_human_actor(p_owner)
$function$
;
-- called by: nobody but other functions
