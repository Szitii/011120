CREATE OR REPLACE FUNCTION companion_private.dm_message_json(m companion_private.dm_messages, p_viewer uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id', m.id, 'conversationId', m.conversation_id, 'senderId', m.sender_id, 'mine', m.sender_id = p_viewer,
    'body', m.body, 'share', case when m.share_kind is not null
      then companion_private.share_json(m.share_kind, m.share_post_id, m.share_comment_id, p_viewer) end,
    'sentAt', m.created_at)
$function$
;
-- called by: nobody but other functions
