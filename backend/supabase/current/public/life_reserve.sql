CREATE OR REPLACE FUNCTION public.life_reserve(p_life uuid, p_claim uuid, p_provider text, p_model text, p_pricing_version text, p_input_tokens bigint, p_output_tokens bigint, p_cost_minor bigint, p_trace text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare l companion_private.companion_life%rowtype; result jsonb;
begin
  l := companion_private.life_for(p_life);
  if l.id is null or l.status <> 'WRITING' or l.claim_id is distinct from p_claim then
    return jsonb_build_object('decision', 'STALE');
  end if;
  result := companion_private.compute_book(companion_private.chat_owner(), l.companion_id, 'LIFE_EVENT_EXPRESSION', 'COMPANION_LIFE', l.id,
    'LIFE', true, p_provider, p_model, p_pricing_version, p_input_tokens, p_output_tokens, p_cost_minor,
    'life/1', 'none', 'life/1', p_trace, 1, encode(sha256(convert_to(l.claim_id::text || ':LIFE','UTF8')), 'hex'));
  if result->>'decision' = 'RESERVED' then
    update companion_private.companion_life set compute_tx = (result->>'transactionId')::uuid where id = l.id;
  end if;
  return result;
end $function$
;
-- called by: companion_api
