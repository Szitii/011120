begin;

-- Two fixes to the local Agent (0105-0111).
--
-- 1. A Companion bound to a local Agent for its one-to-one chat (an agent key with CHAT_RECEIVE and
--    CHAT_REPLY) still had its own turns queued (writing first, reply_to SELF; delivering a
--    reminder, REMINDER), but only the Owner's turns went to the Agent, and the platform never
--    writes a bound chat (chat_claim). So those turns waited for nobody: the chat showed "replying"
--    and a binding could not be changed until they were dropped, and reminders ended MISSED.
--    Now they go to the local Agent too. Its claim says which kind of turn it is:
--      reason    OWNER (answer the Owner's message in body), GREETING (write first if it wants to)
--                or REMINDER (remind the Owner of reminder.note); body is null for the last two.
--    Saying nothing (an empty answer, or [不说话]) ends a GREETING as PASSED; a reminder is
--    delivered all the same, in plain words, as the platform does when its model has no words for
--    it. When the Agent does not take a turn of its own: a GREETING is let go after two minutes
--    (as before, and the scheduler now comes back for it), a REMINDER is delivered in plain words
--    after five, so it is never lost because the Agent is offline.
--
-- 2. Likes made through an agent key (POST /v0/agent/likes) are refused past 50 a day (in the
--    time zone of the Companion's agent settings), and while paused or outside active hours, all
--    in the database (agent_like). The Owner's own likes are not changed.

-- ---------- 1. a bound chat's own turns go to the local Agent ----------

-- As in 0105, for the Companion's own turns too; only the Owner's turn has an input message.
create or replace function companion_private.local_agent_enqueue()
returns trigger language plpgsql security definer set search_path='' as $$
declare c companion_private.chats%rowtype;
begin
  if new.status <> 'PENDING' or new.reply_to is null or new.reply_to not in ('OWNER', 'SELF', 'REMINDER') then return new; end if;
  select * into c from companion_private.chats where id = new.chat_id;
  if c.direct_companion_id is null or c.direct_companion_id <> new.companion_id then return new; end if;
  select k.id into new.local_agent_key from companion_private.agent_keys k where k.owner_id = c.owner_id
    and k.companion_id = c.direct_companion_id and k.revoked_at is null and k.scopes @> array['CHAT_RECEIVE','CHAT_REPLY'];
  if new.local_agent_key is null or new.reply_to <> 'OWNER' then return new; end if;
  select m.id into new.local_agent_input from companion_private.chat_messages m where m.chat_id = c.id
    and m.companion_id is null and m.status = 'SENT' and m.created_at = new.created_at order by m.id limit 1;
  return new;
end $$;

-- As in 0105, plus the Companion's own turns: {id, claimId, chatId, body, reason, reminder}.
-- Turns that are no longer wanted are let go first, as chat_claim does: one of its own initiative
-- after ten minutes or once the Owner wrote again, a reminder's once its reminder is no longer
-- waiting (cancelled), and any after three tries (an optional one gives its reminder back).
create or replace function public.local_agent_claim(p_key uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare k companion_private.agent_keys%rowtype; m companion_private.chat_messages%rowtype;
  c companion_private.chats%rowtype; body text; claim uuid; r companion_private.chat_reminders%rowtype;
begin
  k := companion_private.local_agent_key(p_key, 'CHAT_RECEIVE');
  select * into c from companion_private.chats where owner_id = k.owner_id and direct_companion_id = k.companion_id for update;
  if not found then return null; end if;
  loop
    select * into m from companion_private.chat_messages where local_agent_key = k.id and chat_id = c.id
      and status = 'PENDING' order by created_at, id limit 1;
    if not found then return null; end if;
    if m.claim_id is not null and m.claimed_at > now() - interval '2 minutes' then return null; end if;
    body := null;
    r := null;
    if m.reply_to = 'OWNER' then
      select h.body into body from companion_private.chat_messages h where h.id = m.local_agent_input
        and h.chat_id = c.id and h.companion_id is null and h.status = 'SENT';
    elsif m.reply_to = 'REMINDER' then
      select * into r from companion_private.chat_reminders where turn_id = m.id and status = 'WAITING';
    end if;
    exit when m.attempts < 3 and case m.reply_to
      when 'OWNER' then body is not null
      when 'SELF' then m.created_at >= now() - interval '10 minutes' and not exists(select 1 from companion_private.chat_messages h
        where h.chat_id = c.id and h.companion_id is null and h.status = 'SENT' and h.created_at > m.created_at)
      when 'REMINDER' then r.id is not null
      else false end;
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
  update companion_private.chat_messages set claim_id = claim, claimed_at = now(), attempts = attempts + 1 where id = m.id;
  return jsonb_build_object('id', m.id, 'claimId', claim, 'chatId', c.id, 'body', body,
    'reason', case m.reply_to when 'SELF' then 'GREETING' else m.reply_to end,
    'reminder', case when r.id is not null then jsonb_build_object('note', r.note, 'dueAt', r.due_at) end);
end $$;

-- As in 0111, but an empty answer to a turn of its own is PASSED, not an error; and a reminder
-- the Agent gave no words for (empty, or blocked by the safety scan) is delivered in plain words.
create or replace function public.local_agent_reply(p_key uuid, p_reply uuid, p_claim uuid, p_hash text, p_bodies text[], p_blocked boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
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
  if m.status <> 'PENDING' or m.claim_id is distinct from p_claim or m.claimed_at <= now() - interval '2 minutes' then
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
end $$;

-- As in 0106, but a turn of the Companion's own that was waiting for the Agent ends PASSED (it is
-- optional, nothing failed for the Owner), and a reminder's turn gives the reminder back, so the
-- platform delivers it once the binding is gone.
create or replace function companion_private.local_agent_revoke()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if old.revoked_at is null and old.scopes @> array['CHAT_RECEIVE','CHAT_REPLY']
    and (new.revoked_at is not null or not new.scopes @> array['CHAT_RECEIVE','CHAT_REPLY']) then
    perform 1 from companion_private.chats where owner_id = old.owner_id
      and direct_companion_id = old.companion_id for update;
    update companion_private.chat_reminders set turn_id = null where status = 'WAITING' and turn_id in
      (select id from companion_private.chat_messages where local_agent_key = old.id and status = 'PENDING');
    update companion_private.chat_messages set status = case when optional then 'PASSED' else 'FAILED' end,
      failure = case when optional then null else 'UNAVAILABLE' end,
      shown_at = now(), typing_at = null, claim_id = null where local_agent_key = old.id and status = 'PENDING';
  end if;
  return new;
end $$;

-- As in 0070, with two more reasons to come round: a Companion whose chat is bound to a local
-- Agent may write first without a platform model (the Agent writes it), and a turn of its own
-- that the Agent did not take is let go by chat_reach_begin even when nothing new is due.
create or replace function public.chat_reach_due(p_limit integer, p_platform boolean)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('companionId', d.companion_id, 'subject', d.subject) order by d.since), '[]')
  from (
    select s.companion_id, o.auth_user_id as subject, ch.active_at as since
    from companion_private.chat_settings s
    join public.companions c on c.id = s.companion_id and c.status = 'ACTIVE'
    join public.owners o on o.id = c.owner_id and o.status = 'ACTIVE'
    join companion_private.chats ch on ch.direct_companion_id = s.companion_id
    where companion_private.feature_on('COMPANION_REACH') and ((s.proactive <> 'OFF'
      -- A chat is active no earlier than its Owner's last message, and nobody is written to after 7 days of silence.
      and ch.active_at > now() - interval '7 days'
      and (p_platform or exists(select 1 from companion_private.companion_connections k where k.companion_id = s.companion_id)
        or exists(select 1 from companion_private.agent_keys k where k.owner_id = ch.owner_id and k.companion_id = s.companion_id
          and k.revoked_at is null and k.scopes @> array['CHAT_RECEIVE','CHAT_REPLY']))
      and companion_private.chat_greeting_due(ch, s.proactive))
      or exists(select 1 from companion_private.chat_messages h where h.chat_id = ch.id and h.status = 'PENDING'
        and h.reply_to = 'SELF' and h.local_agent_key is not null and coalesce(h.claimed_at, h.created_at) < now() - interval '2 minutes'))
    order by ch.active_at
    limit greatest(0, least(p_limit, 100))) d
$$;

-- As in 0070, for a chat bound to a local Agent (whose turns only the Agent writes):
--   * a reminder's turn the Agent did not take, or took and went silent on, for five minutes is
--     delivered in plain words, as the platform does when its model has nothing: the Owner asked for it;
--   * a reminder that is due is queued even while the Owner's own turns wait for the Agent: the
--     Agent takes them in order, and the reminder is not held up by an Agent that is offline.
create or replace function public.chat_reach_begin(p_companion uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner(); s companion_private.chat_settings%rowtype;
  c companion_private.chats%rowtype; r companion_private.chat_reminders%rowtype; v_turn uuid;
  v_local boolean; v_note text; v_claim uuid;
begin
  s := companion_private.chat_settings_for(p_companion); -- "companion not found" unless it is the Owner's
  if not companion_private.feature_on('COMPANION_REACH') then return jsonb_build_object('status', 'OFF'); end if;
  -- Lock the chat first, like every other writer.
  select * into c from companion_private.chats where owner_id = o and direct_companion_id = p_companion for update;
  if not found then return jsonb_build_object('status', 'NOT_DUE'); end if;
  v_local := exists(select 1 from companion_private.agent_keys k where k.owner_id = o and k.companion_id = p_companion
    and k.revoked_at is null and k.scopes @> array['CHAT_RECEIVE','CHAT_REPLY']);
  -- A turn of its own that nobody wrote within two minutes is let go: it is not written late.
  perform companion_private.chat_abandon_compute(o, h.compute_tx) from companion_private.chat_messages h
    where h.chat_id = c.id and h.status = 'PENDING' and h.reply_to = 'SELF' and h.compute_tx is not null
      and coalesce(h.claimed_at, h.created_at) < now() - interval '2 minutes';
  update companion_private.chat_messages set status = 'PASSED', shown_at = now(), typing_at = null, claim_id = null, compute_tx = null
    where chat_id = c.id and status = 'PENDING' and reply_to = 'SELF' and coalesce(claimed_at, created_at) < now() - interval '2 minutes';
  for v_turn, v_note in select t.id, w.note from companion_private.chat_reminders w
      join companion_private.chat_messages t on t.id = w.turn_id
      where w.companion_id = p_companion and w.status = 'WAITING' and t.status = 'PENDING' and t.local_agent_key is not null
        and coalesce(t.claimed_at, t.created_at) < now() - interval '5 minutes' loop
    v_claim := gen_random_uuid();
    update companion_private.chat_messages set claim_id = v_claim, claimed_at = now() where id = v_turn;
    perform public.chat_finish(v_turn, v_claim, 'SENT', array['提醒你：' || v_note]);
  end loop;
  update companion_private.chat_reminders set status = 'MISSED'
    where companion_id = p_companion and status = 'WAITING' and turn_id is null
      and (due_at < now() - interval '24 hours' or attempts >= 5);
  if exists(select 1 from companion_private.chat_reminders w join companion_private.chat_messages t on t.id = w.turn_id
      where w.companion_id = p_companion and w.status = 'WAITING' and t.status = 'PENDING') then
    return jsonb_build_object('status', 'QUEUED', 'chatId', c.id);
  end if;
  select * into r from companion_private.chat_reminders
    where companion_id = p_companion and status = 'WAITING' and turn_id is null and due_at <= now()
    order by due_at, id limit 1;
  if found then
    if not v_local and exists(select 1 from companion_private.chat_messages where chat_id = c.id and status = 'PENDING') then
      -- Someone is at it, or it was just queued: wait. Left alone for two minutes: write it now, the reminder follows.
      if exists(select 1 from companion_private.chat_messages where chat_id = c.id and status = 'PENDING'
          and coalesce(claimed_at, created_at) > now() - interval '2 minutes') then
        return jsonb_build_object('status', 'BUSY');
      end if;
      return jsonb_build_object('status', 'QUEUED', 'chatId', c.id);
    end if;
    insert into companion_private.chat_messages(chat_id, companion_id, status, reply_to, optional)
      values (c.id, p_companion, 'PENDING', 'REMINDER', true) returning id into v_turn;
    update companion_private.chat_reminders set turn_id = v_turn, attempts = attempts + 1 where id = r.id;
    return jsonb_build_object('status', 'QUEUED', 'chatId', c.id);
  end if;
  if not companion_private.chat_greeting_due(c, s.proactive) then return jsonb_build_object('status', 'NOT_DUE'); end if;
  insert into companion_private.chat_messages(chat_id, companion_id, status, reply_to, optional)
    values (c.id, p_companion, 'PENDING', 'SELF', true);
  return jsonb_build_object('status', 'QUEUED', 'chatId', c.id);
end $$;

-- ---------- 2. an agent key's likes ----------

-- API server only, for an agent key acting as its Companion: like a post or take the like back,
-- within the Owner's agent settings (not paused, within active hours) and at most 50 new likes a
-- day in the settings' time zone. Refused: {refused: PAUSED | OUTSIDE_HOURS | DAILY_LIMIT,
-- likesToday, dailyLikes, settings}; otherwise what community_like answers ({liked, likeCount}).
create function public.agent_like(p_companion uuid, p_post uuid, p_liked boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s companion_private.agent_settings%rowtype; v_view jsonb; reason text; n integer;
  daily constant integer := 50;
begin
  s := companion_private.agent_lock(companion_private.agent_settings_for('COMPANION', p_companion), null);
  v_view := companion_private.agent_settings_json(s);
  reason := companion_private.agent_refusal(s, v_view, 'LIKE', p_post);
  select count(*) into n from public.community_likes where actor_id = s.actor_id
    and created_at >= date_trunc('day', now() at time zone s.time_zone) at time zone s.time_zone;
  if reason is null and p_liked and n >= daily
    and not exists(select 1 from public.community_likes where post_id = p_post and actor_id = s.actor_id) then
    reason := 'DAILY_LIMIT';
  end if;
  if reason is not null then
    return jsonb_build_object('refused', reason, 'likesToday', n, 'dailyLikes', daily, 'settings', v_view);
  end if;
  return public.community_like('COMPANION', p_companion, p_post, p_liked);
end $$;

revoke all on function public.agent_like(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.agent_like(uuid, uuid, boolean) to companion_api;

insert into companion_private.schema_migrations(name) values ('202612110118_local_agent_fixes');

commit;
