CREATE OR REPLACE FUNCTION companion_admin.chat_quota_set(p_daily_calls integer, p_daily_cost_minor bigint, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare q companion_private.chat_quota%rowtype;
begin
  select * into q from companion_private.chat_quota for update;
  update companion_private.chat_quota set daily_calls = p_daily_calls, daily_cost_minor = p_daily_cost_minor, updated_at = now();
  perform companion_private.admin_note('CHAT_QUOTA', 'CHAT_QUOTA', 'daily', null, p_reason, jsonb_build_object(
    'dailyCalls', p_daily_calls, 'dailyCostMinor', p_daily_cost_minor,
    'before', jsonb_build_object('dailyCalls', q.daily_calls, 'dailyCostMinor', q.daily_cost_minor)));
end $function$
;
-- called by: companion_admin
