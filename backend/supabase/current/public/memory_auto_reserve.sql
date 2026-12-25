CREATE OR REPLACE FUNCTION public.memory_auto_reserve(p_companion uuid, p_claim uuid, p_provider text, p_model text, p_pricing_version text, p_input_tokens bigint, p_output_tokens bigint, p_cost_minor bigint, p_trace text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a companion_private.memory_notes%rowtype; result jsonb;
begin
  a := companion_private.memory_notes_for(p_companion);
  if a.claim_id is null or a.claim_id is distinct from p_claim then return jsonb_build_object('decision', 'STALE'); end if;
  result := companion_private.compute_book(companion_private.chat_owner(), p_companion, 'MEMORY_CONSOLIDATION', 'CHAT_MEMORY', a.claim_id,
    'MEMORY', true, p_provider, p_model, p_pricing_version, p_input_tokens, p_output_tokens, p_cost_minor,
    'chat-memory/1', 'none', 'chat-memory/1', p_trace, 1, encode(sha256(convert_to(a.claim_id::text || ':MEMORY','UTF8')), 'hex'));
  if result->>'decision' = 'RESERVED' then
    update companion_private.memory_notes set compute_tx = (result->>'transactionId')::uuid where companion_id = p_companion;
  end if;
  return result;
end $function$
;
-- called by: companion_api
