CREATE OR REPLACE FUNCTION companion_private.local_agent_said(m companion_private.chat_messages, p_viewer uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('text', coalesce(m.body, '[互动]'), 'action', m.action,
    'images', (select jsonb_agg(jsonb_build_object('description', i.description) order by i.position)
      from companion_private.chat_images i where i.message_id = m.id),
    'share', (select case when s->>'public' = 'true' then s else jsonb_build_object('kind', m.share_kind, 'available', false) end
      from companion_private.share_prompt_json(m.share_kind, m.share_post_id, m.share_comment_id, p_viewer) s where m.share_kind is not null))
$function$
;
-- called by: nobody but other functions
