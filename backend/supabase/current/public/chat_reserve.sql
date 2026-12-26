CREATE OR REPLACE FUNCTION public.chat_reserve(p_reply uuid, p_claim uuid, p_purpose text, p_provider text, p_model text, p_pricing_version text, p_input_tokens bigint, p_output_tokens bigint, p_cost_minor bigint, p_trace text, p_step text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c companion_private.chats%rowtype; m companion_private.chat_messages%rowtype; v_chat uuid; result jsonb;
begin
  if p_purpose is null or p_purpose not in ('REPLY', 'DECIDE') or p_step is null or p_step !~ '^[a-z0-9:-]{0,60}$' then
    raise exception using errcode='22023', message='invalid purpose';
  end if;
  select chat_id into v_chat from companion_private.chat_messages where id = p_reply;
  select * into c from companion_private.chats where id = v_chat and owner_id = companion_private.chat_owner() for update;
  if not found then return jsonb_build_object('decision', 'STALE'); end if;
  select * into m from companion_private.chat_messages where id = p_reply;
  if m.status <> 'PENDING' or m.claim_id is distinct from p_claim then return jsonb_build_object('decision', 'STALE'); end if;
  -- A step of this reply whose settlement never arrived (looking at a picture, say): closed, as a failed
  -- call, before the next one is booked over it. Left open, nothing would ever close it, and its
  -- wallet hold would never be given back. The spending cap first, the order compute_book takes its locks in.
  if m.compute_tx is not null and (select e.status from public.compute_ledger_entries e
      where e.transaction_id = m.compute_tx order by e.sequence desc limit 1) in ('RESERVED', 'STARTED') then
    perform 1 from companion_private.platform_spend_cap for update;
    perform companion_private.chat_abandon_compute(c.owner_id, m.compute_tx);
  end if;
  result := companion_private.compute_book(c.owner_id, m.companion_id,
    case p_purpose when 'REPLY' then 'OWNER_DIRECT_RESPONSE' else 'CHAT_TURN_DECISION' end, 'CHAT_MESSAGE', m.id, 'CHAT',
    m.reply_to in ('SELF', 'REMINDER') or (m.optional and c.direct_companion_id is null),
    p_provider, p_model, p_pricing_version, p_input_tokens, p_output_tokens, p_cost_minor, 'chat/1', 'chat-history/1', 'chat-router/1',
    p_trace, m.attempts, encode(sha256(convert_to(m.claim_id::text || ':' || p_purpose || case when p_step = '' then '' else ':' || p_step end,'UTF8')), 'hex'));
  if result->>'decision' = 'RESERVED' then
    update companion_private.chat_messages set compute_tx = (result->>'transactionId')::uuid where id = m.id;
  end if;
  return result;
end $function$
;
-- called by: companion_api
