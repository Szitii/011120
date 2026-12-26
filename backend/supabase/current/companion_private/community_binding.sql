CREATE OR REPLACE FUNCTION companion_private.community_binding(p_companion uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists(select 1 from companion_private.agent_keys k where k.companion_id = p_companion and k.revoked_at is null
    and k.expires_at > now() and 'LOCAL_BINDING' = any(k.scopes) and k.scopes && array['COMMUNITY_POST', 'COMMUNITY_DRAFT'])
$function$
;
-- called by: nobody but other functions
