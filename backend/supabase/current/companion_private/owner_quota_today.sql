CREATE OR REPLACE FUNCTION companion_private.owner_quota_today(p_owner uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare q companion_private.chat_quota%rowtype := companion_private.owner_quota(p_owner);
begin
  update public.compute_budgets set max_model_calls = q.daily_calls, max_input_tokens = q.daily_calls::bigint * 16000,
      max_output_tokens = q.daily_calls::bigint * 2000, max_cost_minor = q.daily_cost_minor
    where owner_id = p_owner and period_start <= now() and now() < period_end and max_model_calls < 1000000;
end $function$
;
-- called by: nobody but other functions
