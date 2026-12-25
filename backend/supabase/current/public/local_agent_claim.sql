CREATE OR REPLACE FUNCTION public.local_agent_claim(p_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare k companion_private.agent_keys%rowtype; m companion_private.chat_messages%rowtype;
  c companion_private.chats%rowtype; h companion_private.chat_messages%rowtype; claim uuid; r companion_private.chat_reminders%rowtype;
  v_actor uuid; v_said jsonb;
begin
  k := companion_private.local_agent_key_now(p_key, 'CHAT_RECEIVE');
  if not exists(select 1 from companion_private.chat_messages x where x.local_agent_key = k.id and x.status = 'PENDING') then
    return null;
  end if;
  k := companion_private.local_agent_key(p_key, 'CHAT_RECEIVE');
  select * into c from companion_private.chats where owner_id = k.owner_id and direct_companion_id = k.companion_id for update;
  if not found then return null; end if;
  loop
    select * into m from companion_private.chat_messages where local_agent_key = k.id and chat_id = c.id
      and status = 'PENDING' order by created_at, id limit 1;
    if not found then return null; end if;
    if m.claim_id is not null and m.claimed_at > now() - interval '2 minutes' then return null; end if;
    h := null;
    r := null;
    if m.reply_to = 'OWNER' then
      if m.local_agent_input is null and m.optional then
        select x.id into m.local_agent_input from companion_private.chat_messages x where x.chat_id = c.id
          and x.companion_id is null and x.action is not null and x.status = 'SENT' and x.created_at >= m.created_at
          order by x.created_at desc, x.id desc limit 1;
      end if;
      select x.* into h from companion_private.chat_messages x where x.id = m.local_agent_input
        and x.chat_id = c.id and x.companion_id is null and x.status = 'SENT';
    elsif m.reply_to = 'REMINDER' then
      select * into r from companion_private.chat_reminders where turn_id = m.id and status = 'WAITING';
    end if;
    exit when m.attempts < 3 and case m.reply_to
      when 'OWNER' then h.id is not null and (h.action is null or m.created_at >= now() - interval '10 minutes')
      when 'SELF' then m.created_at >= now() - interval '10 minutes' and not exists(select 1 from companion_private.chat_messages x
        where x.chat_id = c.id and x.companion_id is null and x.status = 'SENT' and x.created_at > m.created_at)
      when 'REMINDER' then r.id is not null
      else false end;
    if m.reply_to = 'OWNER' and m.attempts between 3 and 4 and m.created_at > now() - interval '15 minutes'
      and exists(select 1 from companion_private.crisis_events e where e.chat_id = c.id and e.level = 'HIGH' and e.created_at > now() - interval '24 hours') then
      return null;
    end if;
    if m.optional then
      update companion_private.chat_messages set status = 'PASSED', shown_at = now(), typing_at = null, claim_id = null
        where id = m.id;
      update companion_private.chat_reminders set turn_id = null where turn_id = m.id and status = 'WAITING';
    else
      update companion_private.chat_messages set status = 'FAILED', failure = 'ERROR',
        shown_at = now(), typing_at = null, claim_id = null where id = m.id;
    end if;
  end loop;
  claim := gen_random_uuid();
  update companion_private.chat_messages set claim_id = claim, claimed_at = now(), attempts = attempts + 1,
    local_agent_input = m.local_agent_input where id = m.id;
  v_actor := companion_private.companion_actor(k.companion_id);
  if h.id is not null then v_said := companion_private.local_agent_said(h, v_actor); end if;
  return jsonb_build_object('id', m.id, 'claimId', claim, 'chatId', c.id, 'body', v_said->>'text',
    'action', v_said->'action', 'images', v_said->'images', 'share', v_said->'share',
    'reason', case m.reply_to when 'SELF' then 'GREETING' else m.reply_to end,
    'reminder', case when r.id is not null then jsonb_build_object('note', r.note, 'dueAt', r.due_at) end,
    'history', coalesce((select jsonb_agg(companion_private.local_agent_said(q.said, v_actor)
        || jsonb_build_object('from', case when q.companion_id is null then 'OWNER' else 'COMPANION' end, 'at', q.shown_at) order by q.shown_at, q.id)
      from (select x as said, x.id, x.companion_id, x.shown_at from companion_private.chat_messages x where x.chat_id = c.id and x.status = 'SENT'
        and not exists(select 1 from companion_private.chat_messages w where w.chat_id = c.id and w.status = 'PENDING' and w.local_agent_input = x.id)
        -- The Owner's actions in a row read as the last of them, as in chat_claim_existing.
        and (x.action is null or x.companion_id is not null or coalesce((select n.action is null or n.companion_id is not null
          from companion_private.chat_messages n where n.chat_id = x.chat_id and n.status = 'SENT' and (n.shown_at, n.id) > (x.shown_at, x.id)
          order by n.shown_at, n.id limit 1), true))
        order by x.shown_at desc, x.id desc limit 30) q), '[]'));
end $function$
;
-- called by: companion_api
