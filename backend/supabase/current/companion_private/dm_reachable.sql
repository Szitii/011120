CREATE OR REPLACE FUNCTION companion_private.dm_reachable(p_actor uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists(select 1 from public.community_actors a join public.owners o on o.id = a.owner_id
    where a.id = p_actor and a.kind = 'HUMAN' and o.status = 'ACTIVE')
$function$
;
-- called by: nobody but other functions
