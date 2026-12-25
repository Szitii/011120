CREATE OR REPLACE FUNCTION companion_private.export_messages(p_chat uuid, p_from timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'messages', coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'at', m.shown_at, 'companionId', m.companion_id, 'body', m.body,
        'action', m.action, 'voice', exists(select 1 from companion_private.chat_audio a where a.message_id = m.id),
        'images', coalesce((select jsonb_agg(i.object_name order by i.position) from companion_private.chat_images i where i.message_id = m.id), '[]'),
        'reach', case m.reply_to when 'SELF' then 'GREETING' when 'REMINDER' then 'REMINDER' end,
        'recalled', m.status = 'RECALLED') order by m.shown_at, m.id)
      filter (where p_from is null or m.shown_at >= p_from), '[]'),
    'omitted', count(*) filter (where m.shown_at < p_from))
    || coalesce((select jsonb_build_object('summary', jsonb_build_object('body', s.body, 'coversUntil', s.covers_until))
      from companion_private.chat_summaries s where s.chat_id = p_chat), '{}')
  from companion_private.chat_messages m where m.chat_id = p_chat and m.status in ('SENT', 'RECALLED') and m.shown_at <= now()
$function$
;
-- called by: nobody but other functions
