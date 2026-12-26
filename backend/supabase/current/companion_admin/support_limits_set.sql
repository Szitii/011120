CREATE OR REPLACE FUNCTION companion_admin.support_limits_set(p_per_action integer, p_per_day integer, p_hours integer, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare l companion_private.support_limits%rowtype; v_reason text := companion_private.admin_reason(p_reason);
begin
  if not companion_private.admin_supervisor() then raise exception using errcode='42501', message='only a supervisor decides'; end if;
  select * into l from companion_private.support_limits for update;
  update companion_private.support_limits set credits_per_action = p_per_action, credits_per_day = p_per_day,
    chat_access_hours = p_hours, updated_at = now();
  perform companion_private.admin_note('SUPPORT_LIMITS', 'SUPPORT_LIMITS', 'support', null, v_reason, jsonb_build_object(
    'creditsPerAction', p_per_action, 'creditsPerDay', p_per_day, 'chatAccessHours', p_hours,
    'before', jsonb_build_object('creditsPerAction', l.credits_per_action, 'creditsPerDay', l.credits_per_day, 'chatAccessHours', l.chat_access_hours)));
  return jsonb_build_object('creditsPerAction', p_per_action, 'creditsPerDay', p_per_day, 'chatAccessHours', p_hours);
end $function$
;
-- called by: companion_admin
