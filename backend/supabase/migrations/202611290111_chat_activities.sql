begin;

alter table companion_private.chat_messages add column activities jsonb;

create or replace function companion_private.chat_message_json(m companion_private.chat_messages)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id', m.id, 'companionId', m.companion_id, 'body', m.body, 'action', m.action,
    'mentions', to_jsonb(m.mentions), 'status', m.status, 'failure', m.failure,
    'connectionFailure', case when m.status = 'FAILED' and m.failure = 'ERROR' then m.failure_detail end,
    'retryable', m.status = 'FAILED' and m.failure = 'ERROR', 'sentAt', m.shown_at,
    'audio', (select jsonb_build_object('durationMs', a.duration_ms) from companion_private.chat_audio a where a.message_id = m.id),
    'images', coalesce((select jsonb_agg(jsonb_build_object('path', i.object_name, 'width', i.width, 'height', i.height,
        'seen', case when i.description is not null then true when i.attempts >= 2 then false end) order by i.position)
      from companion_private.chat_images i where i.message_id = m.id), '[]'),
    'reminder', (select companion_private.chat_reminder_json(r) from companion_private.chat_reminders r
      where r.message_id = m.id order by r.created_at, r.id limit 1),
    'toolRequest', (select companion_private.tool_request_json(t) from companion_private.tool_requests t where t.message_id = m.id),
    'activities', coalesce(m.activities, '[]'::jsonb),
    'reach', case m.reply_to when 'SELF' then 'GREETING' when 'REMINDER' then 'REMINDER' end)
$$;

create or replace function companion_private.chat_progress(c companion_private.chats)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'typing', case when exists(select 1 from companion_private.chat_messages x where x.chat_id = c.id and x.status = 'SENT' and x.shown_at > now())
      then coalesce((select jsonb_agg(distinct x.companion_id) from companion_private.chat_messages x
        where x.chat_id = c.id and x.status = 'SENT' and x.typing_at <= now() and x.shown_at > now()), '[]')
      else coalesce((select case when not x.optional and x.typing_at <= now() then jsonb_build_array(x.companion_id) end
        from companion_private.chat_messages x
        join companion_private.chat_members m on m.chat_id = x.chat_id and m.companion_id = x.companion_id
        where x.chat_id = c.id and x.status = 'PENDING' order by x.created_at, m.position, x.id limit 1), '[]') end,
    'recording', coalesce((select jsonb_agg(distinct x.companion_id) from companion_private.chat_messages x
      join companion_private.chat_audio a on a.message_id = x.id
      where x.chat_id = c.id and x.status = 'SENT' and x.typing_at <= now() and x.shown_at > now()), '[]'),
    'replying', exists(select 1 from companion_private.chat_messages x where x.chat_id = c.id
      and (x.status = 'PENDING' or x.shown_at > now())))
    || coalesce((select jsonb_build_object('activities', x.activities) from companion_private.chat_messages x
      where x.chat_id = c.id and (x.status = 'PENDING' or x.shown_at > now())
        and x.activities is not null and jsonb_array_length(x.activities) > 0
      order by x.created_at, x.id limit 1), '{}'::jsonb)
$$;

create function public.chat_activity_set(p_reply uuid, p_claim uuid, p_activities jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c companion_private.chats%rowtype; m companion_private.chat_messages%rowtype; v_chat uuid;
begin
  if p_activities is not null and jsonb_typeof(p_activities) <> 'array' then
    raise exception using errcode='22023', message='invalid activities';
  end if;
  select chat_id into v_chat from companion_private.chat_messages where id = p_reply;
  select * into c from companion_private.chats where id = v_chat and owner_id = companion_private.chat_owner() for update;
  if not found then return jsonb_build_object('accepted', false); end if;
  select * into m from companion_private.chat_messages where id = p_reply;
  if not found or m.status <> 'PENDING' or m.claim_id is distinct from p_claim then
    return jsonb_build_object('accepted', false);
  end if;
  update companion_private.chat_messages set activities = p_activities where id = m.id;
  return jsonb_build_object('accepted', true);
end $$;

drop function public.chat_finish(uuid, uuid, text, text[], jsonb, text, jsonb);

create function public.chat_finish(p_reply uuid, p_claim uuid, p_outcome text, p_bodies text[], p_audio jsonb default null,
  p_action text default null, p_reminders jsonb default null, p_activities jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c companion_private.chats%rowtype; m companion_private.chat_messages%rowtype; v_chat uuid;
  v_bodies text[] := array(select btrim(b) from unnest(p_bodies) b); n integer := coalesce(cardinality(p_bodies), 0);
  pause interval := companion_private.chat_seconds(0.6); start_at timestamptz; done_at timestamptz; i integer;
  failed boolean := p_outcome in ('ERROR', 'UNAVAILABLE', 'DISABLED', 'QUOTA');
  clip jsonb; v_id uuid; keep integer; acted integer := (p_action is not null)::integer;
  v_due timestamptz; v_note text;
begin
  if p_outcome is null or p_outcome not in ('SENT', 'PASSED', 'BLOCKED', 'ERROR', 'UNAVAILABLE', 'DISABLED', 'QUOTA')
    or (p_outcome = 'SENT') <> (p_bodies is not null)
    or (p_action is not null and (p_outcome <> 'SENT' or p_action not in ('WAVE', 'PAT_HEAD', 'HUG', 'CUDDLE')))
    or (p_outcome = 'SENT' and (n < 1 - acted or n > 12 or exists(select 1 from unnest(v_bodies) b
      where b is null or b !~ '\S' or char_length(b) > 2000)))
    or (p_audio is not null and (p_outcome <> 'SENT' or jsonb_typeof(p_audio) <> 'array' or jsonb_array_length(p_audio) <> n
      or exists(select 1 from jsonb_array_elements(p_audio) e where jsonb_typeof(e) not in ('null', 'object'))))
    or (p_reminders is not null and (jsonb_typeof(p_reminders) <> 'object'
      or jsonb_typeof(coalesce(p_reminders->'cancel', '[]')) <> 'array'
      or jsonb_typeof(coalesce(p_reminders->'set', '{}')) <> 'object'))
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
      begin
        v_note := btrim(p_reminders->'set'->>'note');
        v_due := (p_reminders->'set'->>'at')::timestamp
          at time zone (companion_private.chat_owner_context(c.owner_id, m.companion_id)->>'timeZone');
        if v_due > now() + interval '30 seconds' and v_due < now() + interval '366 days'
          and v_note ~ '\S' and char_length(v_note) <= 100
          and (select count(*) from companion_private.chat_reminders where companion_id = m.companion_id and status = 'WAITING'
            and due_at > now() - interval '24 hours') < 20
          and not exists(select 1 from companion_private.chat_reminders where companion_id = m.companion_id and status = 'WAITING'
            and date_trunc('minute', due_at) = date_trunc('minute', v_due)) then
          insert into companion_private.chat_reminders(chat_id, companion_id, note, due_at, message_id)
            values (c.id, m.companion_id, v_note, v_due, m.id);
        end if;
      exception when data_exception then null;
      end;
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

create or replace function public.local_agent_reply(p_key uuid, p_reply uuid, p_claim uuid, p_hash text, p_bodies text[], p_blocked boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare k companion_private.agent_keys%rowtype; m companion_private.chat_messages%rowtype;
  c companion_private.chats%rowtype; result jsonb;
  v_empty boolean := coalesce(cardinality(p_bodies), 0) = 0;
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
  result := public.chat_finish(p_reply, p_claim,
    case when p_blocked then 'BLOCKED' when v_empty then 'ERROR' else 'SENT' end,
    case when p_blocked or v_empty then null else p_bodies end);
  if (result->>'accepted')::boolean then
    update companion_private.chat_messages set local_agent_result = p_hash where id = p_reply;
  end if;
  return result;
end $$;

revoke all on function public.chat_activity_set(uuid, uuid, jsonb),
  public.chat_finish(uuid, uuid, text, text[], jsonb, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.chat_activity_set(uuid, uuid, jsonb),
  public.chat_finish(uuid, uuid, text, text[], jsonb, text, jsonb, jsonb) to companion_api;

insert into companion_private.schema_migrations(name) values ('202611290111_chat_activities');

commit;
