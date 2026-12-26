CREATE OR REPLACE FUNCTION public.chat_finish(p_reply uuid, p_claim uuid, p_outcome text, p_bodies text[], p_audio jsonb DEFAULT NULL::jsonb, p_action text DEFAULT NULL::text, p_reminders jsonb DEFAULT NULL::jsonb, p_activities jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$
;
-- called by: companion_api
