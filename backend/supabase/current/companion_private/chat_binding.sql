CREATE OR REPLACE FUNCTION companion_private.chat_binding(p_owner uuid, p_companion uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (select k.id from companion_private.agent_keys k
    where k.owner_id = p_owner and k.companion_id = p_companion and k.revoked_at is null
      and k.scopes @> array['CHAT_RECEIVE','CHAT_REPLY']
    limit 1);
end $function$
;
-- called by: nobody but other functions
