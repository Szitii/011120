CREATE OR REPLACE FUNCTION companion_private.feedback_waiting_since(p_feedback uuid)
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(min(m.created_at) filter (where m.created_at > a.answered), max(m.created_at))
  from companion_private.feedback_messages m cross join (select coalesce(greatest(
      (select max(t.created_at) from companion_private.feedback_messages t where t.feedback_id = p_feedback and t.author = 'TEAM'),
      (select max(l.created_at) from companion_private.admin_log l
        where l.target_type = 'FEEDBACK' and l.target_id = p_feedback::text and l.action = 'FEEDBACK_CLOSE')), '-infinity') as answered) a
  where m.feedback_id = p_feedback and m.author = 'OWNER'
$function$
;
-- called by: nobody but other functions
