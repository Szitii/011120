CREATE OR REPLACE FUNCTION public.owner_set_avatar(p_avatar text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner();
begin
  if not companion_private.avatar_ok(p_avatar) or not companion_private.avatar_mine(p_avatar) then
    raise exception using errcode='22023', message='invalid avatar';
  end if;
  update public.owners set avatar_url = p_avatar where id = o and avatar_url is distinct from p_avatar;
  if found then
    insert into public.audit_events(owner_id, actor_type, actor_id, action, target_type, target_id)
      values (o, 'OWNER', o, 'OWNER_SET_AVATAR', 'OWNER', o);
  end if;
  return jsonb_build_object('avatar', p_avatar);
end $function$
;
-- called by: companion_api
