CREATE OR REPLACE FUNCTION companion_private.chat_members_json(p_chat uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(companion_private.chat_companion_json(m.companion_id) order by m.position), '[]')
  from companion_private.chat_members m where m.chat_id = p_chat
$function$
;
-- called by: nobody but other functions
