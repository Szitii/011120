CREATE OR REPLACE FUNCTION companion_private.tool_calls_used()
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select count(*) from companion_private.tool_calls
  where owner_id = companion_private.chat_owner() and created_at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC'
$function$
;
-- called by: nobody but other functions
