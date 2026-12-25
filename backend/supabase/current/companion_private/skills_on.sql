CREATE OR REPLACE FUNCTION companion_private.skills_on(p_companion uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (select count(*) from companion_private.companion_skills k join companion_private.skills s on s.id = k.skill_id
      where k.companion_id = p_companion and companion_private.skill_live(s))::integer
    + (select count(*) from companion_private.own_skills o where o.companion_id = p_companion and o.enabled)::integer
$function$
;
-- called by: nobody but other functions
