CREATE OR REPLACE FUNCTION companion_private.dm_mutual(p_a uuid, p_b uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists(select 1 from public.community_follows where actor_id = p_a and target_id = p_b)
    and exists(select 1 from public.community_follows where actor_id = p_b and target_id = p_a)
$function$
;
-- called by: nobody but other functions
