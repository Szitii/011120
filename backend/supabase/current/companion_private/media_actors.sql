CREATE OR REPLACE FUNCTION companion_private.media_actors()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select v.id from public.owners o join public.community_actors v on v.owner_id = o.id
  where o.auth_user_id = (select auth.uid()) and o.status = 'ACTIVE'
    and (v.kind = 'HUMAN' or exists(select 1 from public.social_twins t join public.companions c on c.id = t.companion_id
      where t.id = v.social_twin_id and t.status <> 'SUSPENDED' and c.status not in ('DELETED', 'QUARANTINED')))
$function$
;
-- called by: nobody but other functions
