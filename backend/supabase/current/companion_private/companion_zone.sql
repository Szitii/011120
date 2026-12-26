CREATE OR REPLACE FUNCTION companion_private.companion_zone(p_companion uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return coalesce(
    (select z.time_zone from public.companions c join companion_private.owner_time_zones z on z.owner_id = c.owner_id where c.id = p_companion),
    (select s.time_zone from companion_private.agent_settings s
      join public.community_actors a on a.id = s.actor_id
      join public.social_twins t on t.id = a.social_twin_id
      where t.companion_id = p_companion and s.revision > 1 order by s.revision desc limit 1),
    (select n.time_zone from companion_private.anniversaries n where n.companion_id = p_companion and n.revision > 1),
    (select y.time_zone from public.companions c join companion_private.owner_cities y on y.owner_id = c.owner_id where c.id = p_companion),
    'Asia/Shanghai');
end $function$
;
-- called by: nobody but other functions
