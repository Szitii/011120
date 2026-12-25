CREATE OR REPLACE FUNCTION companion_admin.wallet_policy_set(p_enabled boolean, p_welcome_credits bigint, p_credits_per_cent integer, p_background_floor bigint, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare p companion_private.wallet_policy%rowtype;
begin
  select * into p from companion_private.wallet_policy for update;
  update companion_private.wallet_policy set enabled = p_enabled, welcome_credits = p_welcome_credits,
    credits_per_cent = p_credits_per_cent, background_floor = p_background_floor, updated_at = now();
  perform companion_private.admin_note('WALLET_POLICY', 'WALLET_POLICY', 'policy', null, p_reason, jsonb_build_object(
    'enabled', p_enabled, 'welcomeCredits', p_welcome_credits, 'creditsPerCent', p_credits_per_cent,
    'backgroundFloor', p_background_floor, 'before', jsonb_build_object('enabled', p.enabled,
      'welcomeCredits', p.welcome_credits, 'creditsPerCent', p.credits_per_cent, 'backgroundFloor', p.background_floor)));
end $function$
;
-- called by: companion_admin
