begin;

-- Chat, 0.11.0: what happens when a model gives nothing usable, and whose turn it is.

-- ---------- a crisis while the Owner's own agent is away ----------

-- As in 0140, but a turn that would end as "your agent is not there" is handed to the server when the Owner
-- said something very serious in this chat in the last day (chat_crisis_note). `agentAway` says why, in the words
-- of failure_detail: no model is asked (the chat goes nowhere the Owner did not agree to), the server answers with
-- a caring line and the help lines (replies.ts), or ends the turn as before. What was said just now does not wait
-- the five minutes an ordinary message is given for the agent to come back. The same for one that the agent took three
-- times and never answered in a way that could be used (local_agent_claim leaves it). Only a server that says it knows
-- `agentAway` (p_away) gets such a turn: an older one would ask the platform's model.
drop function public.chat_claim(uuid);
create function public.chat_claim(p_chat uuid, p_away boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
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
end $$;
revoke all on function public.chat_claim(uuid, boolean) from public, anon, authenticated;
grant execute on function public.chat_claim(uuid, boolean) to companion_api;
create index crisis_events_chat on companion_private.crisis_events(chat_id);

-- As in 0124, but in a group where the words left nobody a turn (all are QUIET and none was asked by name) the first
-- Companion gets one, which it must answer: `queued`.
create or replace function public.chat_crisis_note(p_chat uuid, p_message uuid, p_level text, p_category text, p_notice text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner(); c companion_private.chats%rowtype; f uuid; e uuid; v_notify boolean := false; v_queued boolean := false;
begin
  if p_level is null or p_level not in ('HIGH', 'CONCERN') or p_category is null
      or p_category not in ('SUICIDE', 'SELF_HARM', 'METHOD', 'HOPELESS') then
    raise exception using errcode='22023', message='invalid crisis note';
  end if;
  select * into c from companion_private.chats where id = p_chat and owner_id = o;
  if not found or not exists(select 1 from companion_private.chat_messages m
      where m.id = p_message and m.chat_id = c.id and m.companion_id is null) then
    raise exception using errcode='P0001', message='message not found';
  end if;
  -- One at a time per Owner, so two sends cannot both send the notice.
  f := companion_private.support_of(o);
  perform 1 from companion_private.feedback where id = f for update;
  if exists(select 1 from companion_private.crisis_events where message_id = p_message) then
    return jsonb_build_object('recorded', false, 'notified', false);
  end if;
  v_notify := p_level = 'HIGH' and nullif(btrim(coalesce(p_notice, '')), '') is not null
    and not exists(select 1 from companion_private.crisis_events x where x.owner_id = o and x.notified and x.created_at > now() - interval '24 hours');
  insert into companion_private.crisis_events(owner_id, chat_id, message_id, companion_id, level, category, notified)
    values (o, c.id, p_message, c.direct_companion_id, p_level, p_category, v_notify) returning id into e;
  if v_notify then
    insert into companion_private.feedback_messages(feedback_id, author, operator, body)
      values (f, 'NOTICE', 'system', companion_private.feedback_body(p_notice));
    update companion_private.feedback set updated_at = now() where id = f;
  end if;
  if p_level = 'HIGH' and c.direct_companion_id is null then
    insert into companion_private.chat_messages(chat_id, companion_id, status, reply_to, optional, created_at, typing_at)
      select c.id, mm.companion_id, 'PENDING', 'OWNER', false, m.created_at, now() + companion_private.chat_seconds(1 + 2 * random())
      from companion_private.chat_messages m join companion_private.chat_members mm on mm.chat_id = m.chat_id
      where m.id = p_message and m.status = 'SENT' and companion_private.chat_companion_ok(o, mm.companion_id)
        and not exists(select 1 from companion_private.chat_messages x where x.chat_id = c.id and x.reply_to = 'OWNER' and x.created_at >= m.created_at)
      order by mm.position limit 1;
    v_queued := found;
  end if;
  return jsonb_build_object('recorded', true, 'notified', v_notify, 'queued', v_queued);
end $$;

-- As in 0137, but on the message that said it, where the server can tell which of several that was (p_said: its shown_at).
drop function public.chat_crisis_flag(uuid, text, text);
create function public.chat_crisis_flag(p_reply uuid, p_level text, p_notice text, p_said timestamptz default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare m companion_private.chat_messages%rowtype; v_message uuid;
begin
  select h.* into m from companion_private.chat_messages h join companion_private.chats c on c.id = h.chat_id
    where h.id = p_reply and c.owner_id = companion_private.chat_owner() and h.companion_id is not null
      and h.status = 'SENT' and h.shown_at > now() - interval '10 minutes';
  select h.id into v_message from companion_private.chat_messages h
    where h.chat_id = m.chat_id and h.companion_id is null and h.status = 'SENT' and h.body is not null and h.created_at <= m.created_at
    order by h.shown_at is not distinct from p_said desc, h.shown_at desc, h.id desc limit 1;
  if v_message is null then return jsonb_build_object('recorded', false, 'notified', false); end if;
  if p_level = 'HIGH' then delete from companion_private.crisis_events where message_id = v_message and level = 'CONCERN'; end if;
  return public.chat_crisis_note(m.chat_id, v_message, p_level, case p_level when 'HIGH' then 'SUICIDE' else 'HOPELESS' end, p_notice);
end $$;
revoke all on function public.chat_crisis_flag(uuid, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.chat_crisis_flag(uuid, text, text, timestamptz) to companion_api;

-- As in 0085, plus the two reasons of a local agent: a turn handed over with `agentAway` may end as one after all.
create or replace function public.chat_fail_note(p_reply uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner();
begin
  if p_reason is null or p_reason not in
    ('AUTH_FAILED', 'NO_BALANCE', 'RATE_LIMITED', 'NOT_FOUND', 'UNREACHABLE', 'BAD_ANSWER', 'BLOCKED_ADDRESS', 'ERROR', 'AGENT_OFFLINE', 'AGENT_KEY_EXPIRED') then
    raise exception using errcode='22023', message='invalid reason';
  end if;
  update companion_private.chat_messages m set failure_detail = p_reason
    from companion_private.chats c
    where m.id = p_reply and c.id = m.chat_id and c.owner_id = o and m.status = 'FAILED' and m.failure = 'ERROR';
  return jsonb_build_object('noted', found);
end $$;

-- ---------- several messages in a row ----------

-- For a turn that answers several messages of the Owner's: when each was sent (their created_at). Null: the one it was queued with.
alter table companion_private.chat_messages add column answers timestamptz[];
-- Up to 12 messages of a reply, after an action, and one about a reminder that was not set.
alter table companion_private.chat_messages drop constraint chat_messages_part_check;
alter table companion_private.chat_messages add constraint chat_messages_part_check check (part between 1 and 14);

-- As in 0137, but a Companion's turns for the Owner that are still waiting become one, and the claim says which
-- messages it is to answer (`answers`: when they were sent) and whether it is to tell the result of a call
-- (`resultIn`). While a reply is being written the Owner may go on: what came meanwhile is answered together, by
-- the next one. Turns of the Owner's own agent stay as they are.
create or replace function companion_private.chat_claim_existing(p_chat uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c companion_private.chats%rowtype; m companion_private.chat_messages%rowtype; claim uuid := gen_random_uuid();
  skipped boolean := false; r companion_private.chat_reminders%rowtype; reach boolean; v_actor uuid; v_human uuid;
  v_from timestamptz; k companion_private.chat_quota%rowtype; v_turns uuid[];
begin
  c := companion_private.chat_for(p_chat);
  if exists(select 1 from companion_private.chat_messages where chat_id = c.id and status = 'PENDING'
      and claimed_at > now() - interval '2 minutes') then
    return null;
  end if;
  loop
    select x.* into m from companion_private.chat_messages x
      join companion_private.chat_members mm on mm.chat_id = x.chat_id and mm.companion_id = x.companion_id
      where x.chat_id = c.id and x.status = 'PENDING' order by x.created_at, mm.position, x.id limit 1;
    if not found then
      if not skipped then return null; end if;
      -- A skipped turn ends like a finished one: another Companion may answer what was said.
      -- That queues at most one turn for a Companion that can take part, so this ends.
      skipped := false;
      perform companion_private.chat_queue_followup(c);
      continue;
    end if;
    if m.reply_to = 'OWNER' and m.local_agent_key is null then
      -- What the Owner said in several messages gets one answer: its newest turn takes the ones before it in.
      select array_agg(x.id order by x.created_at desc, x.id desc) into v_turns from companion_private.chat_messages x
        where x.chat_id = c.id and x.companion_id = m.companion_id and x.status = 'PENDING' and x.reply_to = 'OWNER' and x.local_agent_key is null;
      if cardinality(v_turns) > 1 then
        update companion_private.chat_messages x set answers = q.answers, optional = q.optional, typing_at = q.typing_at
          from (select array_agg(distinct a.at order by a.at) as answers, bool_and(y.optional) as optional, min(y.typing_at) as typing_at
            from companion_private.chat_messages y cross join lateral unnest(coalesce(y.answers, array[y.created_at])) a(at)
            where y.id = any(v_turns)) q
          where x.id = v_turns[1];
        perform companion_private.chat_abandon_compute(c.owner_id, x.compute_tx) from companion_private.chat_messages x
          where x.id = any(v_turns[2:]) and x.compute_tx is not null;
        delete from companion_private.tool_requests where message_id = any(v_turns[2:]);
        update companion_private.chat_messages set status = 'PASSED', optional = true, shown_at = now(), typing_at = null,
            claim_id = null, compute_tx = null
          where id = any(v_turns[2:]);
        select * into m from companion_private.chat_messages where id = v_turns[1];
      end if;
    end if;
    perform companion_private.chat_abandon_compute(c.owner_id, m.compute_tx);
    r := null;
    if m.reply_to = 'REMINDER' then
      select * into r from companion_private.chat_reminders where turn_id = m.id and status = 'WAITING';
    end if;
    -- Begun three times and never finished: it ends as a failure. But somebody in a crisis (chat_crisis_note) is still
    -- answered: the server gets it twice more, marked `spent`, to say the caring line without asking a model (replies.ts).
    exit when (m.attempts < 3 or (m.attempts < 5 and m.reply_to = 'OWNER' and exists(select 1 from companion_private.crisis_events e
        where e.chat_id = c.id and e.created_at > now() - interval '24 hours')))
      and companion_private.chat_companion_ok(c.owner_id, m.companion_id)
      and not (m.reply_to = 'SELF' and (m.created_at < now() - interval '10 minutes'
        or exists(select 1 from companion_private.chat_messages h
          where h.chat_id = c.id and h.companion_id is null and h.status = 'SENT' and h.created_at > m.created_at)))
      and not (m.reply_to = 'REMINDER' and r.id is null);
    if m.optional then
      update companion_private.chat_messages set status = 'PASSED', shown_at = now(), typing_at = null, claim_id = null,
        compute_tx = null where id = m.id;
      update companion_private.chat_reminders set turn_id = null where turn_id = m.id and status = 'WAITING';
    else
      update companion_private.chat_messages set status = 'FAILED', shown_at = now(), typing_at = null, claim_id = null,
        compute_tx = null, failure = case when m.attempts >= 3 then 'ERROR' else 'UNAVAILABLE' end where id = m.id;
    end if;
    skipped := true;
  end loop;
  update companion_private.chat_messages set claim_id = claim, claimed_at = now(), attempts = attempts + 1, compute_tx = null
    where id = m.id;
  -- A request an earlier attempt at this reply left behind (the attempt failed before anything was
  -- shown) goes: the reply written now asks for what it asks for, or for nothing.
  delete from companion_private.tool_requests where message_id = m.id;
  reach := m.reply_to = 'OWNER' and c.direct_companion_id is not null and companion_private.feature_on('COMPANION_REACH');
  v_actor := companion_private.companion_actor(m.companion_id);
  v_human := companion_private.owner_human_actor(c.owner_id);
  select * into k from companion_private.chat_quota;
  if exists(select 1 from companion_private.companion_connections x where x.companion_id = m.companion_id and x.kind = 'EXTERNAL') then
    k.history_messages := 30;
  else
    v_from := companion_private.chat_window(c);
  end if;
  return jsonb_build_object('chatId', c.id, 'replyId', m.id, 'claimId', claim, 'replyTo', m.reply_to,
    'answers', case when m.reply_to = 'OWNER' then to_jsonb(coalesce(m.answers, array[m.created_at])) else '[]'::jsonb end,
    -- One of those is no message: the turn tool_request_finish queued for a result.
    'resultIn', m.reply_to = 'OWNER' and exists(select 1 from unnest(coalesce(m.answers, array[m.created_at])) a(at)
      where not exists(select 1 from companion_private.chat_messages h where h.chat_id = c.id and h.companion_id is null and h.shown_at = a.at)),
    'optional', m.optional, 'spent', m.attempts >= 3, 'direct', c.direct_companion_id is not null,
    'companion', companion_private.chat_companion_json(m.companion_id)
      || jsonb_build_object('identity', (select i.identity_document from public.companions x
        join public.companion_identities i on i.id = x.current_identity_version_id where x.id = m.companion_id))
      || jsonb_build_object('settings', companion_private.chat_settings_json(companion_private.chat_settings_for(m.companion_id))),
    'members', companion_private.chat_members_json(c.id),
    'history', coalesce((select jsonb_agg(jsonb_build_object('companionId', q.companion_id,
        'body', case when q.status = 'RECALLED' then '（主人撤回了一条消息）' else q.body end, 'action', q.action,
        'mentions', to_jsonb(q.mentions), 'sentAt', q.shown_at,
        'voice', exists(select 1 from companion_private.chat_audio a where a.message_id = q.id),
        'images', (select jsonb_agg(jsonb_build_object('path', i.object_name, 'description', i.description, 'tries', i.attempts) order by i.position)
          from companion_private.chat_images i where i.message_id = q.id),
        'toolRequest', (select companion_private.tool_request_json(t) - 'id' - 'arguments' from companion_private.tool_requests t where t.message_id = q.id),
        'share', case when q.share_kind is not null
          then companion_private.share_prompt_json(q.share_kind, q.share_post_id, q.share_comment_id, v_actor) end)
        order by q.shown_at, q.id)
      from (select * from companion_private.chat_messages h where h.chat_id = c.id and h.status in ('SENT', 'RECALLED')
          and h.shown_at >= coalesce(v_from, '-infinity')
        -- The Owner's actions in a row read as the last of them, so taps cannot push the conversation out of the window.
        and (h.action is null or h.companion_id is not null or coalesce((select n.action is null or n.companion_id is not null
          from companion_private.chat_messages n
          where n.chat_id = h.chat_id and n.status in ('SENT', 'RECALLED') and (n.shown_at, n.id) > (h.shown_at, h.id)
          order by n.shown_at, n.id limit 1), true))
        order by h.shown_at desc, h.id desc limit k.history_messages) q), '[]'),
    'historyChars', k.history_chars,
    -- Only once older talk has fallen out of the window, and not for an Owner who turned 自动记忆 off.
    'summary', case when v_from is not null and c.direct_companion_id is not null
        and (companion_private.chat_settings_for(m.companion_id)).auto_memory <> 'OFF' then
      (select jsonb_build_object('body', s.body, 'until', s.covers_until) from companion_private.chat_summaries s where s.chat_id = c.id) end,
    'canAct', c.direct_companion_id is not null and companion_private.feature_on('COMPANION_ACTIONS'),
    'reach', case m.reply_to when 'SELF' then jsonb_build_object('kind', 'GREETING')
      when 'REMINDER' then jsonb_build_object('kind', 'REMINDER', 'note', r.note, 'dueAt', r.due_at) end,
    'canRemind', reach,
    'canBrowse', m.reply_to = 'OWNER' and companion_private.feature_on('COMPANION_WEB'),
    'canUseTools', m.reply_to = 'OWNER' and c.direct_companion_id is not null and companion_private.feature_on('COMPANION_TOOLS'),
    'reminders', case when reach then coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'dueAt', q.due_at, 'note', q.note)
        order by q.due_at, q.id)
      from (select * from companion_private.chat_reminders w where w.companion_id = m.companion_id and w.status = 'WAITING'
        and w.turn_id is null and w.due_at > now() - interval '24 hours' order by w.due_at, w.id limit 20) q), '[]') else '[]'::jsonb end,
    'sharable', case when m.reply_to in ('OWNER', 'SELF') and c.direct_companion_id is not null and v_actor is not null
        and companion_private.feature_on('COMPANION_SHARE') then
      coalesce((select jsonb_agg(jsonb_build_object('postId', q.id,
          'author', companion_private.community_actor_json(q.actor_id)->>'displayName', 'body', left(q.body, 200))
          order by q.created_at desc, q.id desc)
        from (select p.* from public.community_posts p
          join public.community_follows f on f.actor_id = v_actor and f.target_id = p.actor_id
          where p.deleted_at is null and p.created_at > now() - interval '7 days'
            and companion_private.community_post_visible(p.id, v_actor) and companion_private.community_post_visible(p.id, v_human)
            and not exists(select 1 from companion_private.chat_messages s where s.chat_id = c.id and s.share_post_id = p.id)
          order by p.created_at desc, p.id desc limit 5) q), '[]') else '[]'::jsonb end,
    'ownerPosts', case when m.reply_to in ('OWNER', 'SELF', 'REMINDER') and c.direct_companion_id is not null
      then companion_private.chat_owner_posts(c.id, v_actor, v_human) else '[]'::jsonb end)
    || companion_private.chat_owner_context(c.owner_id, m.companion_id);
end $$;

-- As in 0137, but a turn that answers several messages loses only the one taken back.
create or replace function public.chat_recall(p_chat uuid, p_message uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c companion_private.chats%rowtype; m companion_private.chat_messages%rowtype; v_paths text[] := '{}';
begin
  -- The Companion, then the chat: memory_auto_save locks the Companion, its notes and last the chat.
  perform 1 from public.companions where id = (select x.direct_companion_id from companion_private.chats x
    where x.id = p_chat and x.owner_id = companion_private.chat_owner()) for no key update;
  c := companion_private.chat_for(p_chat);
  select * into m from companion_private.chat_messages where id = p_message and chat_id = c.id and companion_id is null for update;
  if not found then raise exception using errcode='P0001', message='message not found'; end if;
  if m.status <> 'RECALLED' then
    if m.status <> 'SENT' or m.action is not null or m.shown_at <= now() - interval '24 hours' then
      raise exception using errcode='55000', message='message cannot be recalled';
    end if;
    -- Replies to it not written yet go (as chat_send lets Companions' follow-ups go). One that also answers other
    -- messages is written without it, from the start if it was being written.
    perform companion_private.chat_abandon_compute(c.owner_id, x.compute_tx) from companion_private.chat_messages x
      where x.chat_id = c.id and x.reply_to = 'OWNER' and x.status = 'PENDING' and m.created_at = any(coalesce(x.answers, array[x.created_at]))
        and x.compute_tx is not null;
    update companion_private.chat_messages set status = 'PASSED', optional = true, shown_at = now(), typing_at = null,
        claim_id = null, compute_tx = null
      where chat_id = c.id and reply_to = 'OWNER' and status = 'PENDING' and coalesce(answers, array[created_at]) = array[m.created_at];
    update companion_private.chat_messages set answers = array_remove(answers, m.created_at), claim_id = null, claimed_at = null,
        attempts = 0, compute_tx = null
      where chat_id = c.id and reply_to = 'OWNER' and status = 'PENDING' and m.created_at = any(answers);
    with gone as (delete from companion_private.chat_images where message_id = m.id returning object_name)
    select coalesce(array_agg(object_name), '{}') into v_paths from gone;
    delete from companion_private.chat_audio where message_id = m.id;
    update companion_private.chat_messages set status = 'RECALLED', body = null, mentions = '{}',
        share_kind = null, share_post_id = null, share_comment_id = null
      where id = m.id returning * into m;
    if c.direct_companion_id is not null then perform companion_private.summary_forget(c.direct_companion_id, m.shown_at); end if;
  end if;
  return jsonb_build_object('message', companion_private.chat_message_json(m), 'droppedImages', to_jsonb(v_paths))
    || companion_private.chat_progress(c);
end $$;

-- What a Companion had written for the Owner and was still typing out is shown at once when the Owner speaks again:
-- nothing is lost, and what they say now is not answered behind the rest of it. (What Companions were still to say
-- to each other goes: chat_send.)
create function companion_private.chat_interrupted()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  with late as (
    select x.id, row_number() over (order by x.shown_at desc, x.id desc) as n from companion_private.chat_messages x
      where x.chat_id = new.chat_id and x.status = 'SENT' and x.shown_at > now() and x.companion_id is not null and x.reply_to <> 'COMPANION'),
  shown as (
    update companion_private.chat_messages x set typing_at = null, shown_at = now() - late.n * interval '1 microsecond'
      from late where x.id = late.id returning x.id)
  update companion_private.push_outbox q set due_at = least(q.due_at, now() + interval '5 seconds')
    from shown where q.message_id = shown.id;
  return new;
end $$;
create trigger chat_messages_interrupted before insert on companion_private.chat_messages
  for each row when (new.companion_id is null and new.action is null and new.shown_at = now()) execute function companion_private.chat_interrupted();

-- ---------- how a turn ends ----------

-- As in 0111, but
--  * several reminders may be set at once (p_reminders.set: an object or a list), also two things for one minute, and
--    each that cannot be set is told to the Owner in a last message. One without a readable time has `at` null.
--  * in a group, the last Companion asked says that the day's replies are used up, or the models off, when that is
--    why nobody spoke (0040 let every optional turn end without a word).
create or replace function public.chat_finish(p_reply uuid, p_claim uuid, p_outcome text, p_bodies text[], p_audio jsonb default null,
  p_action text default null, p_reminders jsonb default null, p_activities jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c companion_private.chats%rowtype; m companion_private.chat_messages%rowtype; v_chat uuid;
  v_bodies text[] := array(select btrim(b) from unnest(p_bodies) b); n integer := coalesce(cardinality(p_bodies), 0);
  pause interval := companion_private.chat_seconds(0.6); start_at timestamptz; done_at timestamptz; i integer;
  failed boolean := p_outcome in ('ERROR', 'UNAVAILABLE', 'DISABLED', 'QUOTA');
  clip jsonb; v_id uuid; keep integer; acted integer := (p_action is not null)::integer;
  v_due timestamptz; v_note text; v_sets jsonb := coalesce(p_reminders->'set', '[]'); v_set jsonb; v_zone text; v_why text; v_unset text;
begin
  -- (An older server sends the one reminder by itself.)
  if jsonb_typeof(v_sets) = 'object' then v_sets := jsonb_build_array(v_sets); end if;
  if p_outcome is null or p_outcome not in ('SENT', 'PASSED', 'BLOCKED', 'ERROR', 'UNAVAILABLE', 'DISABLED', 'QUOTA')
    or (p_outcome = 'SENT') <> (p_bodies is not null)
    or (p_action is not null and (p_outcome <> 'SENT' or p_action not in ('WAVE', 'PAT_HEAD', 'HUG', 'CUDDLE')))
    or (p_outcome = 'SENT' and (n < 1 - acted or n > 12 or exists(select 1 from unnest(v_bodies) b
      where b is null or b !~ '\S' or char_length(b) > 2000)))
    or (p_audio is not null and (p_outcome <> 'SENT' or jsonb_typeof(p_audio) <> 'array' or jsonb_array_length(p_audio) <> n
      or exists(select 1 from jsonb_array_elements(p_audio) e where jsonb_typeof(e) not in ('null', 'object'))))
    or (p_reminders is not null and (jsonb_typeof(p_reminders) <> 'object'
      or jsonb_typeof(coalesce(p_reminders->'cancel', '[]')) <> 'array'
      or jsonb_typeof(v_sets) <> 'array' or jsonb_path_exists(v_sets, '$[*] ? (@.type() != "object")')))
    or (p_activities is not null and jsonb_typeof(p_activities) <> 'array') then
    raise exception using errcode='22023', message='invalid reply outcome';
  end if;
  select chat_id into v_chat from companion_private.chat_messages where id = p_reply;
  select * into c from companion_private.chats where id = v_chat and owner_id = companion_private.chat_owner() for update;
  if not found then return jsonb_build_object('accepted', false); end if;
  select * into m from companion_private.chat_messages where id = p_reply;
  if not found or m.status <> 'PENDING' or m.claim_id is distinct from p_claim then return jsonb_build_object('accepted', false); end if;
  if p_outcome = 'PASSED' and not m.optional then
    raise exception using errcode='22023', message='this turn must be answered';
  end if;
  -- Where nobody has to answer, a Companion that has nothing left today just stays quiet. But when that leaves the
  -- Owner without a word from anybody, the last one asked says why.
  if p_outcome in ('QUOTA', 'DISABLED') and m.optional and (c.direct_companion_id is not null or m.reply_to <> 'OWNER'
      or exists(select 1 from companion_private.chat_messages x where x.chat_id = c.id and x.id <> m.id and (x.status = 'PENDING'
        or (x.companion_id is not null and x.status in ('SENT', 'FAILED', 'BLOCKED') and x.created_at >= m.created_at)))) then
    p_outcome := 'PASSED';
    failed := false;
  end if;
  -- Somebody who wrote while a greeting was being written needs none: it would stand under their words as if nobody had
  -- read them, before the answer. (One not begun by then is let go the same way: chat_claim_existing.)
  if p_outcome = 'SENT' and m.reply_to = 'SELF' and exists(select 1 from companion_private.chat_messages h
      where h.chat_id = c.id and h.companion_id is null and h.status = 'SENT' and h.created_at > m.created_at) then
    p_outcome := 'PASSED';
  end if;
  if p_action is not null and c.direct_companion_id is null then
    raise exception using errcode='22023', message='actions belong to one-to-one chats';
  end if;
  perform companion_private.chat_abandon_compute(c.owner_id, m.compute_tx);
  select max(shown_at) + pause into done_at from companion_private.chat_messages
    where chat_id = c.id and companion_id is not null and status in ('SENT', 'FAILED', 'BLOCKED', 'PASSED');
  start_at := greatest(coalesce(m.typing_at, now()), coalesce(done_at, '-infinity'));
  if p_outcome = 'SENT' then
    if p_action is not null then
      done_at := greatest(now(), start_at + companion_private.chat_seconds(1));
      update companion_private.chat_messages set status = 'SENT', action = p_action, typing_at = start_at,
        shown_at = done_at, claim_id = null, compute_tx = null, activities = p_activities where id = m.id;
      start_at := done_at + pause;
    end if;
    for i in 1..n loop
      clip := case when p_audio is null or jsonb_typeof(p_audio -> (i - 1)) = 'null' then null else p_audio -> (i - 1) end;
      done_at := greatest(now(), start_at + companion_private.chat_seconds(case when clip is null
        then least(6, greatest(1, 0.8 + 0.08 * char_length(v_bodies[i])))
        else least(30, greatest(1, (clip ->> 'durationMs')::numeric / 1000)) end));
      if i = 1 and p_action is null then
        update companion_private.chat_messages set status = 'SENT', body = v_bodies[1], typing_at = start_at,
          shown_at = done_at, claim_id = null, compute_tx = null, activities = p_activities where id = m.id;
        v_id := m.id;
      else
        insert into companion_private.chat_messages(chat_id, companion_id, body, status, reply_to, optional, part,
            created_at, typing_at, shown_at)
          values (c.id, m.companion_id, v_bodies[i], 'SENT', m.reply_to, m.optional, i + acted, m.created_at, start_at, done_at)
          returning id into v_id;
      end if;
      if clip is not null then
        insert into companion_private.chat_audio(message_id, mime, duration_ms, characters, bytes)
          values (v_id, clip ->> 'mime', (clip ->> 'durationMs')::integer, (clip ->> 'characters')::integer,
            decode(clip ->> 'data', 'base64'));
      end if;
      start_at := done_at + pause;
    end loop;
    select voice_keep_days into keep from companion_private.chat_quota;
    delete from companion_private.chat_audio where message_id in (select message_id from companion_private.chat_audio
      where created_at < now() - make_interval(days => keep) order by created_at limit 20);
    update companion_private.chat_reminders set status = 'SENT' where turn_id = m.id and status = 'WAITING';
    if p_reminders is not null and c.direct_companion_id is not null and companion_private.feature_on('COMPANION_REACH') then
      begin
        update companion_private.chat_reminders set status = 'CANCELLED'
          where companion_id = m.companion_id and status = 'WAITING' and turn_id is null
            and id in (select x::uuid from jsonb_array_elements_text(coalesce(p_reminders->'cancel', '[]')) x);
      exception when data_exception then null;
      end;
      v_zone := companion_private.chat_owner_context(c.owner_id, m.companion_id)->>'timeZone';
      for v_set in select e from jsonb_array_elements(v_sets) with ordinality q(e, n) order by q.n loop
        v_note := coalesce(btrim(v_set->>'note'), '');
        begin
          v_due := (v_set->>'at')::timestamp at time zone v_zone;
        exception when data_exception then v_due := null;
        end;
        -- The same thing for the same minute is set already. Another thing for that minute is one more.
        continue when exists(select 1 from companion_private.chat_reminders where companion_id = m.companion_id and status = 'WAITING'
          and date_trunc('minute', due_at) = date_trunc('minute', v_due) and note = v_note);
        v_why := case when v_due is null then '时间没看明白，再跟我说一次几点好吗？'
          when v_note !~ '\S' or char_length(v_note) > 100 then '没写清到时候提醒什么，再跟我说一次好吗？'
          when v_due <= now() + interval '30 seconds' then '时间已经过了，或者马上就到。'
          when v_due >= now() + interval '366 days' then '只能设一年以内的。'
          when (select count(*) from companion_private.chat_reminders where companion_id = m.companion_id and status = 'WAITING'
            and due_at > now() - interval '24 hours') >= 20 then '还没到时间的提醒已经有 20 个了，先取消一个吧。' end;
        if v_why is null then
          insert into companion_private.chat_reminders(chat_id, companion_id, note, due_at, message_id)
            values (c.id, m.companion_id, v_note, v_due, m.id);
        else
          v_unset := concat_ws(E'\n', v_unset, case when v_note ~ '\S' then '「' || left(v_note, 100) || '」的提醒' else '提醒' end || '没有设上：' || v_why);
        end if;
      end loop;
      -- What it promised and could not be set is said, in a message of its own after the others.
      if v_unset is not null then
        insert into companion_private.chat_messages(chat_id, companion_id, body, status, reply_to, optional, part, created_at, typing_at, shown_at)
          values (c.id, m.companion_id, left(v_unset, 2000), 'SENT', m.reply_to, m.optional, n + acted + 1, m.created_at,
            start_at, greatest(now(), start_at + companion_private.chat_seconds(1)));
      end if;
    end if;
  else
    update companion_private.chat_messages set
      status = case when failed then 'FAILED' else p_outcome end,
      failure = case when failed then p_outcome end,
      typing_at = null, shown_at = greatest(now(), coalesce(done_at, now())), claim_id = null, compute_tx = null,
      activities = null
    where id = m.id;
    update companion_private.chat_reminders set turn_id = null where turn_id = m.id and status = 'WAITING';
  end if;
  if p_outcome <> 'PASSED' then update companion_private.chats set active_at = now() where id = c.id returning * into c; end if;
  if not exists(select 1 from companion_private.chat_messages where chat_id = c.id and status = 'PENDING') then
    perform companion_private.chat_queue_followup(c);
  end if;
  return jsonb_build_object('accepted', true);
end $$;

-- As in 0129, but a turn that was BLOCKED counts like any other: the same Companion was asked again and again.
CREATE OR REPLACE FUNCTION companion_private.chat_queue_followup(c companion_private.chats)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare since timestamptz;
begin
  if c.direct_companion_id is not null then return; end if;
  select max(shown_at) into since from companion_private.chat_messages where chat_id = c.id and companion_id is null;
  if since is null
    or (select count(*) from companion_private.chat_messages where chat_id = c.id and companion_id is not null
        and status = 'SENT' and part = 1 and created_at >= since) >= 8
    or (select count(*) from companion_private.chat_messages where chat_id = c.id and companion_id is not null
        and part = 1 and created_at >= since) >= 16 then
    return;
  end if;
  insert into companion_private.chat_messages(chat_id, companion_id, status, reply_to, optional)
  select c.id, m.companion_id, 'PENDING', 'COMPANION', true
  from companion_private.chat_members m
  left join companion_private.chat_settings s on s.companion_id = m.companion_id
  cross join lateral (select max(x.shown_at) as last_at from companion_private.chat_messages x
    where x.chat_id = c.id and x.companion_id = m.companion_id and x.status in ('SENT', 'PASSED', 'FAILED', 'BLOCKED')) mine
  where m.chat_id = c.id and companion_private.chat_companion_ok(c.owner_id, m.companion_id)
    and companion_private.chat_interaction_limit(coalesce(s.companion_interaction, 'NORMAL'))
      > (select count(*) from companion_private.chat_messages x where x.chat_id = c.id and x.companion_id = m.companion_id
        and x.reply_to = 'COMPANION' and x.part = 1 and x.status in ('SENT', 'PASSED', 'FAILED', 'BLOCKED') and x.created_at >= since)
    and exists(select 1 from companion_private.chat_messages x where x.chat_id = c.id and x.status = 'SENT'
      and x.companion_id is not null and x.companion_id <> m.companion_id
      and x.shown_at > greatest(since, coalesce(mine.last_at, since)))
  order by mine.last_at asc nulls first, m.position
  limit 1;
end $function$;

-- A reply that may be asked for again: one that went wrong, and one there was no budget or no model for, which
-- may have come back since. Only while who is to answer the chat is the same: one that waited for the Owner's own
-- agent, disconnected since, has nobody to go to, and one from before it was connected is not the agent's (local_agent_retry).
create function companion_private.chat_retryable(m companion_private.chat_messages)
returns boolean language plpgsql stable security definer set search_path='' as $$
begin
  if m.status <> 'FAILED' or (m.failure = 'UNAVAILABLE' and m.local_agent_key is not null) then return false; end if;
  return (m.local_agent_key is null) = not exists(select 1 from companion_private.chats c where c.id = m.chat_id
    and companion_private.chat_binding(c.owner_id, c.direct_companion_id) is not null);
end $$;

-- As in 0116, but retryable as above (asked of the few that failed only: this runs once for every message of a page);
-- of several reminders set in one reply, the soonest.
create or replace function companion_private.chat_message_json(m companion_private.chat_messages)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id', m.id, 'companionId', m.companion_id, 'body', m.body, 'action', m.action,
    'mentions', to_jsonb(m.mentions), 'status', m.status, 'failure', m.failure,
    'connectionFailure', case when m.status = 'FAILED' and m.failure = 'ERROR' then m.failure_detail end,
    'retryable', m.status = 'FAILED' and companion_private.chat_retryable(m), 'sentAt', m.shown_at,
    'audio', (select jsonb_build_object('durationMs', a.duration_ms) from companion_private.chat_audio a where a.message_id = m.id),
    'images', coalesce((select jsonb_agg(jsonb_build_object('path', i.object_name, 'width', i.width, 'height', i.height,
        'seen', case when i.description is not null then true when i.attempts >= 2 then false end) order by i.position)
      from companion_private.chat_images i where i.message_id = m.id), '[]'),
    'reminder', (select companion_private.chat_reminder_json(r) from companion_private.chat_reminders r
      where r.message_id = m.id order by r.created_at, r.due_at, r.id limit 1),
    'toolRequest', (select companion_private.tool_request_json(t) from companion_private.tool_requests t where t.message_id = m.id),
    'activities', coalesce(m.activities, '[]'::jsonb),
    'reach', case m.reply_to when 'SELF' then 'GREETING' when 'REMINDER' then 'REMINDER' end,
    'share', case when m.share_kind is not null then companion_private.share_json(m.share_kind, m.share_post_id, m.share_comment_id,
      (select companion_private.owner_human_actor(c.owner_id) from companion_private.chats c where c.id = m.chat_id)) end)
$$;

-- As in 0085, for every reply that says it is retryable.
create or replace function public.chat_retry(p_chat uuid, p_message uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c companion_private.chats%rowtype; m companion_private.chat_messages%rowtype;
begin
  c := companion_private.chat_for(p_chat);
  select * into m from companion_private.chat_messages where id = p_message and chat_id = c.id and companion_id is not null;
  if not found then raise exception using errcode='P0001', message='message not found'; end if;
  if not companion_private.chat_retryable(m) then raise exception using errcode='55000', message='message cannot be retried'; end if;
  -- Asked again by the Owner, so it must answer now.
  update companion_private.chat_messages set status = 'PENDING', failure = null, failure_detail = null, shown_at = null, optional = false,
    typing_at = now() + companion_private.chat_seconds(1), claim_id = null, claimed_at = null, attempts = 0 where id = m.id;
  return companion_private.chat_progress(c);
end $$;

-- As in 0087, but a turn already being written does not count: it was begun before the result was there.
create or replace function public.tool_request_finish(p_request uuid, p_ok boolean, p_result text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner(); t companion_private.tool_requests%rowtype; c companion_private.chats%rowtype;
begin
  select r.* into t from companion_private.tool_requests r join companion_private.chat_messages m on m.id = r.message_id
    join companion_private.chats x on x.id = m.chat_id
    where r.id = p_request and x.owner_id = o and r.status = 'RUNNING' for update of r;
  if not found then raise exception using errcode='55000', message='request is not running'; end if;
  update companion_private.tool_requests set status = case when coalesce(p_ok, false) then 'DONE' else 'FAILED' end,
    result = left(coalesce(p_result, ''), 4000) where id = t.id returning * into t;
  select x.* into c from companion_private.chats x join companion_private.chat_messages m on m.chat_id = x.id where m.id = t.message_id;
  c := companion_private.chat_for(c.id);
  if companion_private.chat_companion_ok(c.owner_id, t.companion_id)
    and not exists(select 1 from companion_private.chat_messages x where x.chat_id = c.id and x.companion_id = t.companion_id and x.status = 'PENDING'
      and (x.claim_id is null or x.claimed_at < now() - interval '2 minutes')) then
    insert into companion_private.chat_messages(chat_id, companion_id, status, reply_to, optional, typing_at)
      values (c.id, t.companion_id, 'PENDING', 'OWNER', false, now() + companion_private.chat_seconds(1));
    update companion_private.chats set active_at = now() where id = c.id returning * into c;
  end if;
  return jsonb_build_object('request', companion_private.tool_request_json(t)) || companion_private.chat_progress(c);
end $$;

-- ---------- the day's budget ----------

-- As in 0129, but what nobody has to answer in a group is background work: it leaves a quarter of the day
-- to one-to-one chats and to whoever is asked by name.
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
end $function$;

-- As in 0051, plus daily { usedCalls, maxCalls, resetsAt }: the model calls of all the Owner's Companions today, out of how
-- many (all of them when today's cost limit came first), and when the next day begins (as compute_book counts it).
create or replace function public.wallet_get()
returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner(); p companion_private.wallet_policy%rowtype; w companion_private.wallets%rowtype;
  held bigint; v_daily jsonb; day timestamptz := date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';
begin
  if o is null then raise exception using errcode='42501', message='active Owner authentication is required'; end if;
  select * into p from companion_private.wallet_policy;
  select jsonb_build_object('usedCalls', case when b.cost >= q.owner_daily_cost_minor then q.owner_daily_calls else least(b.calls, q.owner_daily_calls) end,
      'maxCalls', q.owner_daily_calls, 'resetsAt', day + interval '24 hours')
    into v_daily from companion_private.chat_quota q
    cross join (select coalesce(sum(x.reserved_calls + x.settled_calls), 0) as calls, coalesce(sum(x.reserved_cost_minor + x.settled_cost_minor), 0) as cost
      from public.compute_budgets x where x.owner_id = o and x.period_start <= now() and now() < x.period_end) b;
  if not p.enabled then return jsonb_build_object('enabled', false, 'daily', v_daily); end if;
  w := companion_private.wallet_for(o);
  select coalesce(sum(free_held + paid_held), 0) into held from companion_private.wallet_holds where owner_id = o;
  return jsonb_build_object('enabled', true, 'daily', v_daily, 'state', w.state, 'available', w.free_credits + w.paid_credits,
    'freeCredits', w.free_credits, 'paidCredits', w.paid_credits, 'reserved', held,
    'creditsPerCent', p.credits_per_cent, 'priceVersion', companion_private.wallet_price_version(p.credits_per_cent),
    'version', w.version);
end $$;

revoke all on function companion_private.chat_interrupted(), companion_private.chat_retryable(companion_private.chat_messages) from public, anon, authenticated;

-- ---------- the console: a model key that stopped working ----------

-- As in 0144, plus `failing`: the keys in use the company would not say the balance of, with what it answered
-- (model-keys.ts asks every ten minutes). One that was revoked is seen here before anybody complains.
create or replace function companion_admin.limits()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'owner', jsonb_build_object('dailyCalls', q.owner_daily_calls, 'dailyCostMinor', q.owner_daily_cost_minor, 'currency', q.currency),
    'awayDays', q.away_days,
    'today', jsonb_build_object(
      'cap', jsonb_build_object('enabled', c.enabled, 'dailyCostMinor', c.daily_cost_minor, 'currency', c.currency,
        'spentMinor', companion_private.platform_spent_today(),
        'reachedAt', h.last_at, 'changedAt', c.updated_at),
      'owners', coalesce((select jsonb_agg(jsonb_build_object('ownerId', x.subject, 'displayName', case when not companion_private.data_hidden(o.id) then o.display_name end, 'at', x.first_at) order by x.first_at desc)
        from (select * from companion_private.limit_hits where day = d.today and kind = 'OWNER' order by first_at desc limit 20) x
        left join public.owners o on o.id = x.subject::uuid), '[]'),
      'ownerCount', (select count(*) from companion_private.limit_hits where day = d.today and kind = 'OWNER'),
      'providers', coalesce((select jsonb_agg(jsonb_build_object('provider', x.subject, 'at', x.last_at) order by x.subject)
        from companion_private.limit_hits x where x.day = d.today and x.kind = 'PROVIDER'), '[]'),
      'keys', coalesce((select jsonb_agg(k.name order by k.name) from companion_private.model_keys k
        where k.used in ('STORED', 'ENV') and k.balance->'ok' = 'true' and k.balance->'enough' = 'false'), '[]'),
      'failing', coalesce((select jsonb_agg(jsonb_build_object('name', k.name, 'why', k.balance->>'why') order by k.name) from companion_private.model_keys k
        where k.used in ('STORED', 'ENV') and k.balance->'ok' = 'false'), '[]')))
  from companion_private.chat_quota q cross join companion_private.platform_spend_cap c
    cross join (select (now() at time zone 'UTC')::date as today) d
    left join companion_private.limit_hits h on h.day = d.today and h.kind = 'PLATFORM'
$$;

insert into companion_private.schema_migrations(name) values ('202612250149_chat');
commit;
