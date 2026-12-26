CREATE OR REPLACE FUNCTION public.own_skill_delete(p_companion uuid, p_skill uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.owned_companion(p_companion); o uuid := companion_private.chat_owner();
begin
  delete from companion_private.own_skills where id = p_skill and companion_id = c;
  if not found then raise exception using errcode='P0001', message='skill not found'; end if;
  insert into public.audit_events(owner_id, companion_id, actor_type, actor_id, action, target_type, target_id)
    values (o, c, 'OWNER', o, 'OWN_SKILL_DELETE', 'SKILL', p_skill);
  return jsonb_build_object('deleted', true);
end $function$
;
-- called by: companion_api
