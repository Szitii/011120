CREATE OR REPLACE FUNCTION companion_private.companion_actor(p_companion uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select a.id from public.community_actors a join public.social_twins t on t.id = a.social_twin_id where t.companion_id = p_companion
$function$
;
-- called by: nobody but other functions
