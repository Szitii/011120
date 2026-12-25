CREATE OR REPLACE FUNCTION companion_private.owner_human_actor(p_owner uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select a.id from public.community_actors a where a.owner_id = p_owner and a.kind = 'HUMAN'
$function$
;
-- called by: nobody but other functions
