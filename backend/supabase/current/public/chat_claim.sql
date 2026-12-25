CREATE OR REPLACE FUNCTION public.chat_claim(p_chat uuid, p_away boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c companion_private.chats%rowtype; k companion_private.agent_keys%rowtype; v_turn uuid; v_note text; v_claim uuid; v_away text;
begin
  c := companion_private.chat_for(p_chat); -- locks the chat, like every other writer
  if c.direct_companion_id is null then return companion_private.chat_claim_existing(p_chat); end if;
  select x.* into k from companion_private.agent_keys x where x.id = companion_private.chat_binding(c.owner_id, c.direct_companion_id);
  -- Turns that wait for a binding that is gone, as revoking ends them (local_agent_revoke).
  update companion_private.chat_reminders set turn_id = null where status = 'WAITING' and turn_id in
    (select m.id from companion_private.chat_messages m where m.chat_id = c.id and m.status = 'PENDING'
      and m.local_agent_key is not null and m.local_agent_key is distinct from k.id);
  update companion_private.chat_messages m set status = case when m.optional then 'PASSED' else 'FAILED' end,
    failure = case when m.optional then null else 'UNAVAILABLE' end,
    shown_at = now(), typing_at = null, claim_id = null
    where m.chat_id = c.id and m.status = 'PENDING' and m.local_agent_key is not null and m.local_agent_key is distinct from k.id;
  if k.id is null then return companion_private.chat_claim_existing(p_chat); end if;

  -- The local agent writes this chat's turns, also one queued before it was bound.
  v_away := case when k.expires_at <= now() then 'AGENT_KEY_EXPIRED'
    when coalesce(k.last_chat_ready_at, k.created_at) < now() - interval '2 minutes' then 'AGENT_OFFLINE' end;
  if p_away and exists(select 1 from companion_private.crisis_events e
      where e.chat_id = c.id and e.level = 'HIGH' and e.created_at > now() - interval '24 hours'
        and (v_away = 'AGENT_KEY_EXPIRED' or (v_away is not null and e.created_at > now() - interval '5 minutes') or exists(select 1 from companion_private.chat_messages m
          where m.chat_id = c.id and m.status = 'PENDING' and ((v_away is not null and greatest(m.created_at, coalesce(m.typing_at, m.created_at)) < now() - interval '5 minutes')
            or (m.local_agent_key = k.id and m.reply_to = 'OWNER' and m.attempts >= 3 and m.claimed_at < now() - interval '2 minutes'))))) then
    return companion_private.chat_claim_existing(p_chat) || jsonb_build_object('agentAway', coalesce(v_away, 'AGENT_OFFLINE'));
  end if;
  if v_away = 'AGENT_KEY_EXPIRED' then
    for v_turn, v_note in select m.id, w.note from companion_private.chat_messages m
        join companion_private.chat_reminders w on w.turn_id = m.id and w.status = 'WAITING'
        where m.chat_id = c.id and m.status = 'PENDING' and m.local_agent_key = k.id loop
      v_claim := gen_random_uuid();
      update companion_private.chat_messages set claim_id = v_claim, claimed_at = now() where id = v_turn;
      perform public.chat_finish(v_turn, v_claim, 'SENT', array['提醒你：' || v_note]);
    end loop;
    update companion_private.chat_messages m set status = case when m.optional then 'PASSED' else 'FAILED' end,
      failure = case when m.optional then null else 'ERROR' end, failure_detail = case when m.optional then null else 'AGENT_KEY_EXPIRED' end,
      shown_at = now(), typing_at = null, claim_id = null
      where m.chat_id = c.id and m.status = 'PENDING' and m.local_agent_key = k.id;
  elsif v_away = 'AGENT_OFFLINE' then
    -- (Its own greetings and reminders are let go or delivered by chat_reach_begin. A turn tried again waits from then on: chat_retry sets typing_at.
    -- A hug, which need not be answered, waits no longer than a message.)
    update companion_private.chat_messages m set status = case when m.optional then 'PASSED' else 'FAILED' end,
      failure = case when m.optional then null else 'ERROR' end, failure_detail = case when m.optional then null else 'AGENT_OFFLINE' end,
      shown_at = now(), typing_at = null, claim_id = null
      where m.chat_id = c.id and m.status = 'PENDING' and m.local_agent_key = k.id and m.reply_to = 'OWNER'
        and greatest(m.created_at, coalesce(m.typing_at, m.created_at)) < now() - interval '5 minutes'
        and (m.claimed_at is null or m.claimed_at < now() - interval '2 minutes');
  end if;
  return null;
end $function$
;
-- called by: companion_api
