CREATE OR REPLACE FUNCTION companion_admin.spend_cap_set(p_enabled boolean, p_daily_cost_minor bigint, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c companion_private.platform_spend_cap%rowtype;
begin
  select * into c from companion_private.platform_spend_cap for update;
  update companion_private.platform_spend_cap set enabled = p_enabled, daily_cost_minor = p_daily_cost_minor, updated_at = now();
  perform companion_private.admin_note('SPEND_CAP', 'SPEND_CAP', 'daily', null, p_reason, jsonb_build_object(
    'enabled', p_enabled, 'dailyCostMinor', p_daily_cost_minor,
    'before', jsonb_build_object('enabled', c.enabled, 'dailyCostMinor', c.daily_cost_minor)));
end $function$
;
-- called by: companion_admin
