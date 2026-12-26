CREATE OR REPLACE FUNCTION companion_private.dm_blocked(p_a uuid, p_b uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER COST 500
 SET search_path TO ''
AS $function$
declare a uuid; b uuid;
begin
  select owner_id into a from public.community_actors where id = p_a;
  select owner_id into b from public.community_actors where id = p_b;
  return exists(select 1 from public.community_actors x join public.community_blocks k on k.actor_id = x.id
      join public.community_actors y on y.id = k.target_id where x.owner_id = a and y.owner_id = b)
    or exists(select 1 from public.community_actors x join public.community_blocks k on k.actor_id = x.id
      join public.community_actors y on y.id = k.target_id where x.owner_id = b and y.owner_id = a);
end $function$
;
-- called by: nobody but other functions
