CREATE OR REPLACE FUNCTION public.companion_set_avatar(p_companion uuid, p_avatar text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.owned_companion(p_companion); o uuid := companion_private.chat_owner();
begin
  if not companion_private.avatar_ok(p_avatar) or not companion_private.avatar_mine(p_avatar) then
    raise exception using errcode='22023', message='invalid avatar';
  end if;
  update public.companions set avatar = p_avatar, updated_at = now() where id = c and avatar is distinct from p_avatar;
  if found then
    insert into public.audit_events(owner_id, companion_id, actor_type, actor_id, action, target_type, target_id)
      values (o, c, 'OWNER', o, 'COMPANION_SET_AVATAR', 'COMPANION', c);
  end if;
  return jsonb_build_object('avatar', p_avatar);
end $function$
;
-- called by: companion_api
