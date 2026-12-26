CREATE OR REPLACE FUNCTION companion_private.dm_state(c companion_private.dm_conversations, p_me uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when c.state = 'DECLINED' and c.started_by = p_me then 'REQUEST' else c.state end
$function$
;
-- called by: nobody but other functions
