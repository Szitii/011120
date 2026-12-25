CREATE OR REPLACE FUNCTION public.agent_auto_reserve(p_run uuid, p_claim uuid, p_provider text, p_model text, p_pricing_version text, p_input_tokens bigint, p_output_tokens bigint, p_cost_minor bigint, p_trace text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r companion_private.agent_runs%rowtype; result jsonb;
begin
  r := companion_private.agent_run_for(p_run);
  if r.id is null or r.status <> 'WRITING' or r.claim_id is distinct from p_claim then
    return jsonb_build_object('decision', 'STALE');
  end if;
  result := companion_private.compute_book(companion_private.chat_owner(), r.companion_id, 'COMMUNITY_POST', 'COMMUNITY_POST', r.id,
    'POST', true, p_provider, p_model, p_pricing_version, p_input_tokens, p_output_tokens, p_cost_minor,
    'community-post/1', 'none', 'community-post/1', p_trace, 1, encode(sha256(convert_to(r.claim_id::text || ':POST','UTF8')), 'hex'));
  if result->>'decision' = 'RESERVED' then
    update companion_private.agent_runs set compute_tx = (result->>'transactionId')::uuid where id = r.id;
  end if;
  return result;
end $function$
;
-- called by: companion_api
