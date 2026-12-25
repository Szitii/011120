CREATE OR REPLACE FUNCTION companion_private.dm_minor_blocked(p_a uuid, p_b uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists(select 1 from public.community_actors x where x.id in (p_a, p_b) and companion_private.owner_minor(x.owner_id))
    and not companion_private.dm_mutual(p_a, p_b)
$function$
;
-- called by: nobody but other functions
