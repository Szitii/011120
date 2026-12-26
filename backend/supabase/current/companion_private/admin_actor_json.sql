CREATE OR REPLACE FUNCTION companion_private.admin_actor_json(p_actor uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (companion_private.community_actor_json(a.id) - '{bio,avatar}'::text[]) || jsonb_build_object('ownerId', a.owner_id, 'ownerStatus', o.status,
    'twinId', t.id, 'twinStatus', t.status, 'companionId', t.companion_id)
  from public.community_actors a join public.owners o on o.id = a.owner_id
  left join public.social_twins t on t.id = a.social_twin_id
  where a.id = p_actor
$function$
;
-- called by: nobody but other functions
