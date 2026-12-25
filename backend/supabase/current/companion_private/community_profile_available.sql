CREATE OR REPLACE FUNCTION companion_private.community_profile_available(p_actor uuid, p_viewer uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER COST 500
 SET search_path TO ''
AS $function$
begin
  return (select exists(select 1 from public.community_actors a join public.owners o on o.id=a.owner_id
    left join public.social_twins t on t.id=a.social_twin_id
    left join public.companions c on c.id=t.companion_id
    left join public.social_personas s on s.id=t.active_social_persona_id
    where a.id=p_actor and o.status='ACTIVE' and
      (a.kind='HUMAN' or (t.status<>'SUSPENDED' and c.status not in ('DELETED','QUARANTINED')
        and (a.id=p_viewer or s.profile_visibility='PUBLIC')))));
end $function$
;
-- called by: nobody but other functions
