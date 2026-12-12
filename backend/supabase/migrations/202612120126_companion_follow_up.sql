begin;

-- 记着要问的事 (follow-ups), plan 'AI 情感第一' 5.1, decided 2026-12-12: the Owner says something is
-- coming (an interview on Monday, a doctor's visit, a trip), and a few days later the Companion asks
-- how it went, as a friend would.
--
--   - Noted down by the auto memory (memory_auto_begin/finish): the same model call that notes the
--     memories also writes "待问 2026年12月15日：主人周一面试，问问结果怎么样" lines. No extra call.
--     Each has the day to ask on (after the thing happens), at most 60 days ahead.
--   - From that day on, for 3 days, chat_owner_context hands it to every turn (`followUps`, at most
--     3, numbered in the prompt). The Companion asks when it fits; a proactive greeting may start
--     with it. When it asked, or the Owner told how it went, the reply carries [问过:1] and the API
--     server calls chat_follow_up_done: the follow-up is gone. One nobody asked is gone after the
--     3 days. No history is kept.
--   - At most 10 waiting per Companion; a sentence it already waits on is not added twice.
--   - The operators' switch COMPANION_FOLLOW_UP starts off. While it is off nothing is noted down,
--     nothing is handed to a turn, and nothing is removed by a mark.
-- Not in the Owner's data export and not shown in the app: like the mood, it is the Companion's
-- own working note and lives a few days or weeks. It goes when the Companion is deleted.

-- ---------- the switch ----------

alter table companion_private.feature_switches drop constraint feature_switches_key_check;
alter table companion_private.feature_switches add constraint feature_switches_key_check
  check (key in ('GROUP_CHAT_CREATE', 'GROUP_CHAT_SEND', 'COMMUNITY_NEW_NOTICES', 'COMPANION_ACTIONS', 'VOICE_INPUT', 'COMPANION_REACH',
    'COMPANION_WEB', 'COMPANION_TOOLS', 'PUSH', 'COMPANION_MOOD', 'COVENANT_REQUIRED', 'COMPANION_WEATHER', 'COMPANION_SHARE', 'USER_DMS',
    'COMPANION_FOLLOW_UP'));
insert into companion_private.feature_switches(key, enabled) values ('COMPANION_FOLLOW_UP', false);

-- ---------- the follow-ups ----------

create table companion_private.companion_follow_ups (
  id uuid primary key default gen_random_uuid(),
  companion_id uuid not null references public.companions(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 100),
  ask_on date not null,
  created_at timestamptz not null default now()
);
create index companion_follow_ups_companion on companion_private.companion_follow_ups(companion_id, ask_on);
alter table companion_private.companion_follow_ups enable row level security;
alter table companion_private.companion_follow_ups force row level security;
revoke all on companion_private.companion_follow_ups from public, anon, authenticated;

-- The Owner's today on the clock every prompt about the Companion uses (chat_owner_context's
-- timeZone, from the agent settings), so a day the model works out and the day checked agree.
create function companion_private.owner_today(p_companion uuid)
returns date language sql stable security definer set search_path='' as $$
  select (now() at time zone coalesce((select s.time_zone from companion_private.agent_settings s
    join public.community_actors a on a.id = s.actor_id
    join public.social_twins t on t.id = a.social_twin_id
    where t.companion_id = p_companion order by s.revision desc limit 1), 'Asia/Shanghai'))::date
$$;

-- How many days, its own included, a follow-up is asked about.
create function companion_private.follow_up_days()
returns integer language sql immutable set search_path='' as $$ select 3 $$;

-- The follow-ups whose day has come (that day and the 2 after it), the earliest first, at most 3:
-- [{id, body, askOn}]; [] while the switch is off. Callers check the Companion is the Owner's.
create function companion_private.follow_ups_due(p_companion uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select case when not companion_private.feature_on('COMPANION_FOLLOW_UP') then '[]'::jsonb else coalesce((
    select jsonb_agg(jsonb_build_object('id', q.id, 'body', q.body, 'askOn', q.ask_on) order by q.ask_on, q.created_at, q.id)
    from (select f.* from companion_private.companion_follow_ups f, companion_private.owner_today(p_companion) t(today)
      where f.companion_id = p_companion and f.ask_on <= today and f.ask_on > today - companion_private.follow_up_days()
      order by f.ask_on, f.created_at, f.id limit 3) q), '[]'::jsonb) end
$$;

-- As in 0115, plus `followUps` (the follow-ups due now; [] while the switch is off). Every model
-- call about the Companion gets this: a reply, a greeting, a diary.
create or replace function companion_private.chat_owner_context(p_owner uuid, p_companion uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'timeZone', coalesce((select s.time_zone from companion_private.agent_settings s
      join public.community_actors a on a.id = s.actor_id
      join public.social_twins t on t.id = a.social_twin_id
      where t.companion_id = p_companion order by s.revision desc limit 1), 'Asia/Shanghai'),
    'ownerName', coalesce(
      (select s.owner_title from companion_private.chat_settings s where s.companion_id = p_companion),
      (select coalesce(a.human_display_name, o.display_name) from public.owners o
        left join public.community_actors a on a.owner_id = o.id and a.kind = 'HUMAN' where o.id = p_owner)),
    'mood', companion_private.mood_now(p_companion),
    'canFeel', companion_private.feature_on('COMPANION_MOOD'),
    'days', jsonb_build_object(
      -- The same today as marry, divorce and the days list (the anniversary's time zone).
      'today', companion_private.home_today(p_companion),
      'together', (select start_date from companion_private.anniversaries where companion_id = p_companion),
      'married', (select day from companion_private.companion_days where companion_id = p_companion and kind = 'MARRIED' and ended_on is null),
      'divorced', (select max(ended_on) from companion_private.companion_days where companion_id = p_companion and kind = 'MARRIED'
        and not exists(select 1 from companion_private.companion_days where companion_id = p_companion and kind = 'MARRIED' and ended_on is null)),
      'own', coalesce((select jsonb_agg(jsonb_build_object('title', title, 'date', day) order by day)
        from companion_private.companion_days where companion_id = p_companion and kind = 'CUSTOM'), '[]')),
    'secret', (select jsonb_build_object('phrase', phrase, 'meaning', meaning) from companion_private.companion_secrets where companion_id = p_companion),
    'city', case when companion_private.feature_on('COMPANION_WEATHER') then companion_private.owner_city_json(p_owner) end,
    'followUps', companion_private.follow_ups_due(p_companion))
$$;

-- As in 0069, plus `canAsk` (the switch is on: the notes may add follow-ups) and `followUps` (the
-- ones it already waits on, the earliest first, for the notes not to repeat them).
create or replace function public.memory_auto_begin(p_companion uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner(); a companion_private.memory_notes%rowtype;
  s companion_private.chat_settings%rowtype; v_chat uuid; v_until timestamptz := now(); said integer; need integer;
  v_ask boolean := companion_private.feature_on('COMPANION_FOLLOW_UP');
begin
  a := companion_private.memory_notes_for(p_companion);
  s := companion_private.chat_settings_for(p_companion);
  if a.claim_id is not null then
    if a.claimed_at > now() - interval '3 minutes' then return jsonb_build_object('status', 'WRITING'); end if;
    perform companion_private.chat_abandon_compute(o, a.compute_tx);
    update companion_private.memory_notes set claim_id = null, claimed_at = null, compute_tx = null, pending_until = null,
      failed_at = now() where companion_id = p_companion;
    return jsonb_build_object('status', case when s.auto_memory = 'OFF' then 'OFF' else 'NOT_DUE' end);
  end if;
  if s.auto_memory = 'OFF' then return jsonb_build_object('status', 'OFF'); end if;
  if a.failed_at > now() - interval '10 minutes' then return jsonb_build_object('status', 'NOT_DUE'); end if;
  select id into v_chat from companion_private.chats where owner_id = o and direct_companion_id = p_companion;
  select count(*) into said from companion_private.chat_messages h
    where h.chat_id = v_chat and h.companion_id is null and h.body is not null and h.status = 'SENT'
      and h.shown_at > coalesce(a.covers_until, '-infinity') and h.shown_at <= v_until;
  need := case s.auto_memory when 'OFTEN' then 10 else 50 end;
  if said < need then return jsonb_build_object('status', 'NOT_DUE'); end if;
  update companion_private.memory_notes set claim_id = gen_random_uuid(), claimed_at = now(), pending_until = v_until, compute_tx = null
    where companion_id = p_companion returning * into a;
  return jsonb_build_object('status', 'WRITE', 'claimId', a.claim_id,
    'companion', companion_private.chat_companion_json(p_companion),
    'timeZone', companion_private.chat_owner_context(o, p_companion)->'timeZone',
    'messages', coalesce((select jsonb_agg(jsonb_build_object('companionId', q.companion_id, 'body', q.body, 'action', null,
        'sentAt', q.shown_at) order by q.shown_at, q.id)
      from (select h.* from companion_private.chat_messages h
        where h.chat_id = v_chat and h.body is not null and h.status = 'SENT'
          and h.shown_at > coalesce(a.covers_until, '-infinity') and h.shown_at <= v_until
        order by h.shown_at desc, h.id desc limit 130) q), '[]'),
    'memories', coalesce((select jsonb_agg(q.body order by q.created_at desc, q.id desc)
      from (select m.* from companion_private.companion_memories m where m.companion_id = p_companion
        order by m.created_at desc, m.id desc limit 60) q), '[]'),
    'known', coalesce((select jsonb_agg(companion_private.memory_json(m) order by m.created_at desc, m.id desc)
      from companion_private.companion_memories m where m.companion_id = p_companion), '[]'),
    'canAsk', v_ask,
    'followUps', case when not v_ask then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object('id', f.id, 'body', f.body, 'askOn', f.ask_on) order by f.ask_on, f.created_at, f.id)
      from companion_private.companion_follow_ups f
      where f.companion_id = p_companion and f.ask_on > companion_private.owner_today(p_companion) - companion_private.follow_up_days()), '[]') end);
end $$;

drop function public.memory_auto_finish(uuid, uuid, text[], uuid[]);
-- As in 0069, plus p_follow_ups: [{body, askOn}] (at most 2; body 1 to 100 characters, askOn a
-- date), or null. It comes last with a default, so the API server deployed before this migration
-- keeps working and adds none. While the switch is off they are ignored; so is one whose day is
-- not from today to 60 days ahead, one it already waits on, and any beyond 10 waiting. Follow-ups
-- no longer asked about (their day and the 2 after it are over) are removed here.
-- Returns {"accepted", "added", "replaced", "followUps"} (followUps: how many were added).
create function public.memory_auto_finish(p_companion uuid, p_claim uuid, p_bodies text[], p_replaces uuid[] default null,
  p_follow_ups jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a companion_private.memory_notes%rowtype; v_body text; i integer; took boolean;
  added integer := 0; replaced integer := 0; asked integer := 0; f jsonb; v_on date; v_today date;
begin
  if cardinality(p_bodies) > 2 or exists(select 1 from unnest(p_bodies) b
      where b is null or b !~ '\S' or char_length(btrim(b)) > 500)
    or (p_replaces is not null and cardinality(p_replaces) <> cardinality(p_bodies)) then
    raise exception using errcode='22023', message='invalid memories';
  end if;
  if p_follow_ups is not null and (jsonb_typeof(p_follow_ups) <> 'array' or jsonb_array_length(p_follow_ups) > 2
      or exists(select 1 from jsonb_array_elements(p_follow_ups) e
        where jsonb_typeof(e) <> 'object' or jsonb_typeof(e->'body') <> 'string' or jsonb_typeof(e->'askOn') <> 'string'
          or btrim(e->>'body') = '' or char_length(btrim(e->>'body')) > 100 or (e->>'askOn') !~ '^\d{4}-\d{2}-\d{2}$')) then
    raise exception using errcode='22023', message='invalid follow-ups';
  end if;
  -- The Companion before its notes, the order memory_add takes them in (it counts under this lock).
  perform companion_private.locked_companion(p_companion);
  a := companion_private.memory_notes_for(p_companion);
  if a.claim_id is null or a.claim_id is distinct from p_claim then
    return jsonb_build_object('accepted', false, 'added', 0, 'replaced', 0, 'followUps', 0);
  end if;
  perform companion_private.chat_abandon_compute(companion_private.chat_owner(), a.compute_tx);
  if p_bodies is null then
    update companion_private.memory_notes set claim_id = null, claimed_at = null, compute_tx = null, pending_until = null,
      failed_at = now() where companion_id = p_companion;
    return jsonb_build_object('accepted', true, 'added', 0, 'replaced', 0, 'followUps', 0);
  end if;
  for i in 1 .. cardinality(p_bodies) loop
    v_body := btrim(p_bodies[i]);
    took := false;
    if p_replaces[i] is not null then
      delete from companion_private.companion_memories
        where id = p_replaces[i] and companion_id = p_companion and source = 'AUTO' and body <> v_body;
      took := found;
    end if;
    if exists(select 1 from companion_private.companion_memories where companion_id = p_companion and body = v_body) then
      -- It already says so elsewhere: the outdated memory is gone, and that is all.
      if took then replaced := replaced + 1; end if;
      continue;
    end if;
    if (select count(*) from companion_private.companion_memories where companion_id = p_companion) >= 200 then
      delete from companion_private.companion_memories where id = (select id from companion_private.companion_memories
        where companion_id = p_companion and source = 'AUTO' and created_at < now() order by created_at, id limit 1);
      exit when not found;
    end if;
    insert into companion_private.companion_memories(companion_id, body, source) values (p_companion, v_body, 'AUTO');
    if took then replaced := replaced + 1; else added := added + 1; end if;
  end loop;
  v_today := companion_private.owner_today(p_companion);
  delete from companion_private.companion_follow_ups
    where companion_id = p_companion and ask_on <= v_today - companion_private.follow_up_days();
  if companion_private.feature_on('COMPANION_FOLLOW_UP') then
    for f in select * from jsonb_array_elements(coalesce(p_follow_ups, '[]')) loop
      v_on := case when companion_private.valid_date_text(f->>'askOn') then (f->>'askOn')::date end;
      continue when v_on is null or v_on < v_today or v_on > v_today + 60;
      continue when exists(select 1 from companion_private.companion_follow_ups
        where companion_id = p_companion and body = btrim(f->>'body'));
      exit when (select count(*) from companion_private.companion_follow_ups where companion_id = p_companion) >= 10;
      insert into companion_private.companion_follow_ups(companion_id, body, ask_on) values (p_companion, btrim(f->>'body'), v_on);
      asked := asked + 1;
    end loop;
  end if;
  update companion_private.memory_notes set covers_until = pending_until, pending_until = null, claim_id = null, claimed_at = null,
    compute_tx = null, failed_at = null where companion_id = p_companion;
  return jsonb_build_object('accepted', true, 'added', added, 'replaced', replaced, 'followUps', asked);
end $$;

-- A date the text names, like '2026-12-15' (2026-02-30 names none).
create function companion_private.valid_date_text(p text)
returns boolean language plpgsql immutable set search_path='' as $$
begin
  return p ~ '^\d{4}-\d{2}-\d{2}$' and to_char(p::date, 'YYYY-MM-DD') = p;
exception when others then
  return false;
end $$;

-- The follow-ups a shown reply (p_reply, the reply chat_claim handed out) dealt with: it asked, or
-- the Owner told how it went ([问过:1]). They are removed. Nothing changes for a reply that is not
-- a Companion's shown message of the last 10 minutes in a chat of this Owner, for ids that are not
-- that Companion's follow-ups, or while the switch is off. Returns {done: how many were removed}.
create function public.chat_follow_up_done(p_reply uuid, p_ids uuid[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_companion uuid; n integer;
begin
  if p_ids is null or cardinality(p_ids) > 3 then raise exception using errcode='22023', message='invalid follow-ups'; end if;
  select h.companion_id into v_companion from companion_private.chat_messages h
    join companion_private.chats c on c.id = h.chat_id
    where h.id = p_reply and c.owner_id = companion_private.chat_owner() and h.companion_id is not null
      and h.status = 'SENT' and h.shown_at > now() - interval '10 minutes';
  if v_companion is null or not companion_private.feature_on('COMPANION_FOLLOW_UP') then
    return jsonb_build_object('done', 0);
  end if;
  delete from companion_private.companion_follow_ups where companion_id = v_companion and id = any(p_ids);
  get diagnostics n = row_count;
  return jsonb_build_object('done', n);
end $$;

-- A deleted Companion's follow-ups go with it (companion_delete keeps the row of the Companion).
create function companion_private.companion_follow_ups_forget()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  delete from companion_private.companion_follow_ups where companion_id = new.id;
  return null;
end $$;
create trigger companions_follow_ups_forget after update of status on public.companions
  for each row when (new.status = 'DELETED') execute function companion_private.companion_follow_ups_forget();

revoke all on function companion_private.owner_today(uuid), companion_private.follow_up_days(), companion_private.follow_ups_due(uuid),
  companion_private.valid_date_text(text), companion_private.companion_follow_ups_forget(),
  public.memory_auto_finish(uuid, uuid, text[], uuid[], jsonb), public.chat_follow_up_done(uuid, uuid[])
  from public, anon, authenticated;
-- Writing a Companion's memories is the server's job: not reachable through Supabase's own REST API.
grant execute on function public.memory_auto_finish(uuid, uuid, text[], uuid[], jsonb) to companion_api;
-- Like chat_mood_set: only the API server, which read the mark.
grant execute on function public.chat_follow_up_done(uuid, uuid[]) to companion_api;

insert into companion_private.schema_migrations(name) values ('202612120126_companion_follow_up');

commit;
