CREATE OR REPLACE FUNCTION companion_admin.voice_prices_set(p_plan_points integer, p_speak_cents_per_million numeric, p_hear_cents_per_hour numeric, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare p companion_private.voice_prices%rowtype;
begin
  select * into p from companion_private.voice_prices for update;
  update companion_private.voice_prices set plan_points = p_plan_points, speak_cents_per_million = p_speak_cents_per_million,
    hear_cents_per_hour = p_hear_cents_per_hour, updated_at = now();
  perform companion_private.admin_note('VOICE_PRICES', 'VOICE_PRICES', 'prices', null, p_reason, jsonb_build_object(
    'planPoints', p_plan_points, 'speakCentsPerMillion', p_speak_cents_per_million, 'hearCentsPerHour', p_hear_cents_per_hour,
    'before', jsonb_build_object('planPoints', p.plan_points, 'speakCentsPerMillion', p.speak_cents_per_million,
      'hearCentsPerHour', p.hear_cents_per_hour)));
end $function$
;
-- called by: companion_admin
