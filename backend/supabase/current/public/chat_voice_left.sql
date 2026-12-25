CREATE OR REPLACE FUNCTION public.chat_voice_left()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
      'left', case when x.capped is null then greatest(0, q.daily_voice - companion_private.chat_voice_used(false)) else 0 end,
      'ownerLeft', case when x.capped is distinct from 'BOTH' then greatest(0, q.daily_owner_voice - companion_private.chat_voice_used(true)) else 0 end)
    || case when x.capped is null then '{}'::jsonb else jsonb_build_object('capped', x.capped) end
  from companion_private.owner_quota(companion_private.chat_owner()) q
  cross join lateral (select case when not c.enabled then null
      when s.spent + p.hear_cents_per_hour / 60 > c.daily_cost_minor then 'BOTH'
      when s.spent + 720 / 1000000.0 * p.speak_cents_per_million > c.daily_cost_minor * 0.9 then 'SPEAK' end as capped
    from companion_private.platform_spend_cap c cross join companion_private.voice_prices p
      cross join (select companion_private.platform_spent_today() as spent) s) x
  where companion_private.chat_owner() is not null
$function$
;
-- called by: companion_api
