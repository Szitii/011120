CREATE OR REPLACE FUNCTION companion_private.local_agent_key(p_key uuid, p_scope text)
 RETURNS companion_private.agent_keys
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform 1 from companion_private.agent_keys x where x.id = p_key and x.owner_id = companion_private.chat_owner() for update;
  return companion_private.local_agent_key_now(p_key, p_scope);
end $function$
;
-- called by: nobody but other functions
