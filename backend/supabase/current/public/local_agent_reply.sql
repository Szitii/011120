CREATE OR REPLACE FUNCTION public.local_agent_reply(p_key uuid, p_reply uuid, p_claim uuid, p_hash text, p_bodies text[], p_blocked boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare k companion_private.agent_keys%rowtype; m companion_private.chat_messages%rowtype;
  c companion_private.chats%rowtype; result jsonb;
  v_empty boolean := coalesce(cardinality(p_bodies), 0) = 0; v_note text;
begin
  k := companion_private.local_agent_key(p_key, 'CHAT_REPLY');
  select * into c from companion_private.chats where owner_id = k.owner_id and direct_companion_id = k.companion_id for update;
  if not found then return jsonb_build_object('accepted', false); end if;
  select * into m from companion_private.chat_messages where id = p_reply and local_agent_key = k.id and chat_id = c.id;
  if not found then return jsonb_build_object('accepted', false); end if;
  if m.local_agent_result is not null then
    return jsonb_build_object('accepted', m.local_agent_result = p_hash);
  end if;
  -- The claim is still this agent's until the turn is handed out again (local_agent_claim, after two minutes
  -- and only when it asks): an answer that took longer is taken, as chat_finish takes the platform's.
  if m.status <> 'PENDING' or m.claim_id is distinct from p_claim then
    return jsonb_build_object('accepted', false);
  end if;
  if m.reply_to = 'REMINDER' and (p_blocked or v_empty) then
    select note into v_note from companion_private.chat_reminders where turn_id = m.id and status = 'WAITING';
  end if;
  result := public.chat_finish(p_reply, p_claim,
    case when v_note is not null then 'SENT' when p_blocked then 'BLOCKED'
      when v_empty then case when m.optional then 'PASSED' else 'ERROR' end else 'SENT' end,
    case when v_note is not null then array['提醒你：' || v_note] when p_blocked or v_empty then null else p_bodies end);
  if (result->>'accepted')::boolean then
    update companion_private.chat_messages set local_agent_result = p_hash where id = p_reply;
  end if;
  return result;
end $function$
;
-- called by: companion_api
