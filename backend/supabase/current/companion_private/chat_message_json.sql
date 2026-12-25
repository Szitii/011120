CREATE OR REPLACE FUNCTION companion_private.chat_message_json(m companion_private.chat_messages)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id', m.id, 'companionId', m.companion_id, 'body', m.body, 'action', m.action,
    'mentions', to_jsonb(m.mentions), 'status', m.status, 'failure', m.failure,
    'connectionFailure', case when m.status = 'FAILED' and m.failure = 'ERROR' then m.failure_detail end,
    'retryable', m.status = 'FAILED' and companion_private.chat_retryable(m), 'sentAt', m.shown_at,
    'audio', (select jsonb_build_object('durationMs', a.duration_ms) from companion_private.chat_audio a where a.message_id = m.id),
    'images', coalesce((select jsonb_agg(jsonb_build_object('path', i.object_name, 'width', i.width, 'height', i.height,
        'seen', case when i.description is not null then true when i.attempts >= 2 then false end) order by i.position)
      from companion_private.chat_images i where i.message_id = m.id), '[]'),
    'reminder', (select companion_private.chat_reminder_json(r) from companion_private.chat_reminders r
      where r.message_id = m.id order by r.created_at, r.due_at, r.id limit 1),
    'toolRequest', (select companion_private.tool_request_json(t) from companion_private.tool_requests t where t.message_id = m.id),
    'activities', coalesce(m.activities, '[]'::jsonb),
    'reach', case m.reply_to when 'SELF' then 'GREETING' when 'REMINDER' then 'REMINDER' end,
    'share', case when m.share_kind is not null then companion_private.share_json(m.share_kind, m.share_post_id, m.share_comment_id,
      (select companion_private.owner_human_actor(c.owner_id) from companion_private.chats c where c.id = m.chat_id)) end)
$function$
;
-- called by: nobody but other functions
