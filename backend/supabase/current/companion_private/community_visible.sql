CREATE OR REPLACE FUNCTION companion_private.community_visible(p_actor uuid, p_viewer uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER COST 1000
 SET search_path TO ''
AS $function$
begin
  return (select companion_private.community_profile_available(p_actor,p_viewer)
    and not exists(
      select 1 from public.community_actors pa, public.community_actors pv, public.community_blocks b
        join public.community_actors t on t.id=b.target_id
      where pa.id=p_actor and pv.id=p_viewer and pa.owner_id<>pv.owner_id
        and ((b.actor_id=p_viewer and t.owner_id=pa.owner_id) or (b.actor_id=p_actor and t.owner_id=pv.owner_id))));
end $function$
;
-- called by: nobody but other functions
