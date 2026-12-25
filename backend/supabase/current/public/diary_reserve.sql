CREATE OR REPLACE FUNCTION public.diary_reserve(p_entry uuid, p_claim uuid, p_provider text, p_model text, p_pricing_version text, p_input_tokens bigint, p_output_tokens bigint, p_cost_minor bigint, p_trace text, p_step text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare e companion_private.diary_entries%rowtype; result jsonb;
begin
  if p_step is null or p_step !~ '^[a-z0-9:-]{0,60}$' then raise exception using errcode='22023', message='invalid step'; end if;
  e := companion_private.diary_entry_for(p_entry);
  if e.id is null or e.status <> 'WRITING' or e.claim_id is distinct from p_claim then
    return jsonb_build_object('decision', 'STALE');
  end if;
  -- The settlement of the step before may not have arrived: closed first, as in chat_reserve.
  if e.compute_tx is not null and (select l.status from public.compute_ledger_entries l
      where l.transaction_id = e.compute_tx order by l.sequence desc limit 1) in ('RESERVED', 'STARTED') then
    perform 1 from companion_private.platform_spend_cap for update;
    perform companion_private.chat_abandon_compute(companion_private.chat_owner(), e.compute_tx);
  end if;
  result := companion_private.compute_book(companion_private.chat_owner(), e.companion_id, 'DIARY_ENTRY', 'DIARY_ENTRY', e.id,
    'DIARY', true, p_provider, p_model, p_pricing_version, p_input_tokens, p_output_tokens, p_cost_minor,
    'diary/1', 'diary-material/1', 'diary/1', p_trace, 1, encode(sha256(convert_to(e.claim_id::text || ':DIARY' || case when p_step = '' then '' else ':' || p_step end,'UTF8')), 'hex'));
  if result->>'decision' = 'RESERVED' then
    update companion_private.diary_entries set compute_tx = (result->>'transactionId')::uuid where id = e.id;
  end if;
  return result;
end $function$
;
-- called by: companion_api
