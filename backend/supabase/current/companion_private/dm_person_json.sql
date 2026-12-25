CREATE OR REPLACE FUNCTION companion_private.dm_person_json(p_actor uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when o.status = 'DELETED'
      then jsonb_build_object('id', a.id, 'kind', 'HUMAN', 'displayName', '已注销用户', 'handle', 'human_' || replace(a.id::text, '-', ''),
        'bio', '', 'avatar', null)
      else companion_private.community_actor_json(a.id) end
    || jsonb_build_object('closed', o.status = 'DELETED')
  from public.community_actors a join public.owners o on o.id = a.owner_id where a.id = p_actor
$function$
;
-- called by: nobody but other functions
