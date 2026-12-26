CREATE OR REPLACE FUNCTION public.shared_skill_withdraw(p_skill uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner();
begin
  delete from companion_private.skills where id = p_skill and author_id = o;
  if not found then raise exception using errcode='P0001', message='skill not found'; end if;
  insert into public.audit_events(owner_id, actor_type, actor_id, action, target_type, target_id)
    values (o, 'OWNER', o, 'SKILL_UNSHARE', 'SKILL', p_skill);
  return jsonb_build_object('deleted', true);
end $function$
;
-- called by: companion_api
