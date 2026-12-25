CREATE OR REPLACE FUNCTION companion_private.dm_report_person(p_actor uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('actorId', a.id, 'ownerId', o.id, 'displayName', companion_private.community_actor_json(a.id)->>'displayName',
    'status', o.status)
  from public.community_actors a join public.owners o on o.id = a.owner_id where a.id = p_actor
$function$
;
-- called by: nobody but other functions
