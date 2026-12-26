CREATE OR REPLACE FUNCTION companion_private.agent_run_for(p_run uuid)
 RETURNS companion_private.agent_runs
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select r.* from companion_private.agent_runs r join public.companions c on c.id = r.companion_id
  where r.id = p_run and c.owner_id = companion_private.chat_owner() for update of r
$function$
;
-- called by: nobody but other functions
