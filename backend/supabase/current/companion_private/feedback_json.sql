CREATE OR REPLACE FUNCTION companion_private.feedback_json(p_feedback uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id', f.id, 'kind', 'FEEDBACK', 'status', f.status, 'createdAt', f.created_at, 'updatedAt', f.updated_at,
    'unread', exists(select 1 from companion_private.feedback_messages m
      where m.feedback_id = f.id and m.author <> 'OWNER' and m.created_at > f.owner_read_at),
    'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'author', case when m.author = 'OWNER' then 'OWNER' else 'TEAM' end,
        'body', m.body, 'createdAt', m.created_at) order by m.created_at, m.id)
      from companion_private.feedback_messages m where m.feedback_id = f.id), '[]'))
  from companion_private.feedback f where f.id = p_feedback
$function$
;
-- called by: nobody but other functions
