CREATE OR REPLACE FUNCTION companion_private.chat_claim_existing(p_chat uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$
;
-- called by: nobody but other functions
