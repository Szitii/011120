CREATE OR REPLACE FUNCTION public.own_skill_save(p_companion uuid, p_skill uuid, p_title text, p_body text, p_enabled boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.locked_companion(p_companion); o uuid := companion_private.chat_owner();
  s companion_private.own_skills%rowtype; v_title text := btrim(p_title); v_body text := btrim(p_body, E' \t\r\n'); was_on boolean := false;
begin
  if v_title is null or v_title !~ '\S' or char_length(v_title) > 20 or v_title ~ '[[:cntrl:]]'
    or v_body is null or v_body !~ '\S' or char_length(v_body) > 600 or p_enabled is null then
    raise exception using errcode='22023', message='invalid skill';
  end if;
  if p_skill is not null then
    select * into s from companion_private.own_skills where id = p_skill and companion_id = c;
    if not found then raise exception using errcode='P0001', message='skill not found'; end if;
    was_on := s.enabled;
  else
    -- The same skill sent again (a retry): the one that is there, and nothing new.
    select * into s from companion_private.own_skills where companion_id = c and title = v_title and body = v_body limit 1;
    if found then return companion_private.own_skill_json(s); end if;
    if (select count(*) from companion_private.own_skills where companion_id = c) >= 10 then
      raise exception using errcode='55000', message='own skill limit reached';
    end if;
  end if;
  if p_enabled and not was_on and companion_private.skills_on(c) >= 5 then
    raise exception using errcode='55000', message='skill limit reached';
  end if;
  if p_skill is null then
    insert into companion_private.own_skills(companion_id, title, body, enabled) values (c, v_title, v_body, p_enabled) returning * into s;
  else
    update companion_private.own_skills set title = v_title, body = v_body, enabled = p_enabled, updated_at = now()
      where id = p_skill returning * into s;
  end if;
  insert into public.audit_events(owner_id, companion_id, actor_type, actor_id, action, target_type, target_id)
    values (o, c, 'OWNER', o, 'OWN_SKILL_SAVE', 'SKILL', s.id);
  return companion_private.own_skill_json(s);
end $function$
;
-- called by: companion_api
