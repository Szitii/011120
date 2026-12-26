CREATE OR REPLACE FUNCTION public.chat_reminder_cancel(p_companion uuid, p_reminder uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.owned_companion(p_companion); o uuid := companion_private.chat_owner();
begin
  update companion_private.chat_reminders set status = 'CANCELLED'
    where id = p_reminder and companion_id = c and status = 'WAITING';
  if not found then raise exception using errcode='P0001', message='reminder not found'; end if;
  insert into public.audit_events(owner_id, companion_id, actor_type, actor_id, action, target_type, target_id)
    values (o, c, 'OWNER', o, 'CHAT_REMINDER_CANCEL', 'COMPANION', c);
  return jsonb_build_object('deleted', true);
end $function$
;
-- called by: companion_api
