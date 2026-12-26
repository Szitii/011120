CREATE OR REPLACE FUNCTION companion_private.admin_note(p_action text, p_target_type text, p_target_id text, p_owner uuid, p_reason text, p_detail jsonb DEFAULT '{}'::jsonb)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  insert into companion_private.admin_log(action, target_type, target_id, owner_id, reason, detail)
    values (p_action, p_target_type, p_target_id, p_owner, companion_private.admin_reason(p_reason), p_detail)
$function$
;
-- called by: nobody but other functions
