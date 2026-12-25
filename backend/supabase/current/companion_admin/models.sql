CREATE OR REPLACE FUNCTION companion_admin.models()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'switches', coalesce((select jsonb_agg(jsonb_build_object('scope', s.scope, 'key', s.key, 'enabled', s.enabled,
        'note', s.note, 'updatedAt', s.updated_at) order by s.scope, s.key) from companion_private.model_switches s), '[]'),
    'quota', (select jsonb_build_object('dailyCalls', q.daily_calls, 'dailyCostMinor', q.daily_cost_minor,
        'currency', q.currency, 'updatedAt', q.updated_at) from companion_private.chat_quota q),
    'cap', (select jsonb_build_object('enabled', c.enabled, 'dailyCostMinor', c.daily_cost_minor, 'currency', c.currency,
        'spentTodayMinor', companion_private.platform_spent_today(), 'updatedAt', c.updated_at) from companion_private.platform_spend_cap c),
    'wallet', (select jsonb_build_object('enabled', p.enabled, 'welcomeCredits', p.welcome_credits,
        'creditsPerCent', p.credits_per_cent, 'backgroundFloor', p.background_floor, 'updatedAt', p.updated_at)
      from companion_private.wallet_policy p))
$function$
;
-- called by: companion_admin
