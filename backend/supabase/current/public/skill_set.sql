CREATE OR REPLACE FUNCTION public.skill_set(p_companion uuid, p_skill uuid, p_enabled boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.locked_companion(p_companion); -- first, so two requests cannot both count 4
  o uuid := companion_private.chat_owner();
begin
  if p_enabled is null then raise exception using errcode='22023', message='invalid skill'; end if;
  -- Locked against being taken off the shelf or taken back at this moment: a switch-on that waited
  -- for that sees it gone, instead of leaving a row behind for a skill nobody can see.
  perform 1 from companion_private.skills s where s.id = p_skill and companion_private.skill_live(s) for share;
  if not found then raise exception using errcode='P0001', message='skill not found'; end if;
  if p_enabled then
    if not exists(select 1 from companion_private.companion_skills where companion_id = c and skill_id = p_skill) then
      if companion_private.skills_on(c) >= 5 then raise exception using errcode='55000', message='skill limit reached'; end if;
      insert into companion_private.companion_skills(companion_id, skill_id) values (c, p_skill);
    end if;
  else
    delete from companion_private.companion_skills where companion_id = c and skill_id = p_skill;
  end if;
  insert into public.audit_events(owner_id, companion_id, actor_type, actor_id, action, target_type, target_id)
    values (o, c, 'OWNER', o, 'SKILL_SET', 'SKILL', p_skill);
  return public.skill_list(c);
end $function$
;
-- called by: companion_api
