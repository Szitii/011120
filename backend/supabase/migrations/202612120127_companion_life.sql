begin;

-- 家机自己的生活, plan 'AI 情感第一' 5.1, decided 2026-12-12: a Companion has days of its own (what
-- it did, read, noticed), and brings them up when it talks to its Owner, as a person would.
--
--   - Once a day per Companion, from 7:00 on its Owner's clock (the one every prompt uses), the API server writes
--     2 to 3 short lines of what the Companion did that day (life_due, life_begin, life_reserve,
--     life_finish), with the persona and the last 3 days of its life, so the days follow on.
--   - Only for Companions whose Owner wrote to them in the one-to-one chat in the last 3 days, and
--     only for those on the platform's models (no connection of the Owner's own): the platform pays
--     for the call, the Owner's own key is never used for it, and the persona is not sent anywhere
--     it is not sent already. An Owner's own agent has its own life.
--   - Booked in the compute ledger like a diary entry (reason LIFE_EVENT_EXPRESSION, event
--     COMPANION_LIFE, wallet purpose LIFE), so the daily budget, the platform cap and the wallet
--     all apply. A failed day is tried again after an hour.
--   - Every model call about the Companion gets today's and yesterday's (chat_owner_context `life`).
--   - 7 days are kept. The operators' switch COMPANION_LIFE starts off; while it is off nothing is
--     written and no turn is told.
-- Not in the Owner's data export and not shown in the app (yet): it is the Companion's own story,
-- a few lines a day. It goes when the Companion is deleted.

-- ---------- the switch ----------

alter table companion_private.feature_switches drop constraint feature_switches_key_check;
alter table companion_private.feature_switches add constraint feature_switches_key_check
  check (key in ('GROUP_CHAT_CREATE', 'GROUP_CHAT_SEND', 'COMMUNITY_NEW_NOTICES', 'COMPANION_ACTIONS', 'VOICE_INPUT', 'COMPANION_REACH',
    'COMPANION_WEB', 'COMPANION_TOOLS', 'PUSH', 'COMPANION_MOOD', 'COVENANT_REQUIRED', 'COMPANION_WEATHER', 'COMPANION_SHARE', 'USER_DMS',
    'COMPANION_FOLLOW_UP', 'COMPANION_LIFE'));
insert into companion_private.feature_switches(key, enabled) values ('COMPANION_LIFE', false);

alter table companion_private.wallet_entries drop constraint wallet_entries_purpose_check;
alter table companion_private.wallet_entries add constraint wallet_entries_purpose_check
  check (purpose is null or purpose in ('CHAT', 'DIARY', 'POST', 'MEMORY', 'LIFE'));

-- ---------- the days ----------

create table companion_private.companion_life (
  id uuid primary key default gen_random_uuid(),
  companion_id uuid not null references public.companions(id) on delete cascade,
  -- The Owner's day (companion_private.owner_today).
  day date not null,
  status text not null check (status in ('WRITING', 'DONE', 'FAILED')),
  body text check (char_length(body) between 1 and 300),
  claim_id uuid,
  compute_tx uuid,
  tried_at timestamptz not null default now(),
  unique (companion_id, day),
  check ((status = 'DONE') = (body is not null))
);
alter table companion_private.companion_life enable row level security;
alter table companion_private.companion_life force row level security;
revoke all on companion_private.companion_life from public, anon, authenticated;

-- From this hour of the Owner's day on, the day's life is written.
create function companion_private.life_hour()
returns integer language sql immutable set search_path='' as $$ select 7 $$;

-- Why the Companion has no life written today, or null when it may: OFF (the switch), OWN_MODEL (a
-- connection of the Owner's own), NOT_DUE (too early in the day, or the Owner has not written in
-- the one-to-one chat for 3 days). Callers check the Companion is an active one.
create function companion_private.life_refusal(p_companion uuid)
returns text language sql stable security definer set search_path='' as $$
  select case
    when not companion_private.feature_on('COMPANION_LIFE') then 'OFF'
    when exists(select 1 from companion_private.companion_connections k where k.companion_id = p_companion) then 'OWN_MODEL'
    when extract(hour from now() at time zone coalesce((select s.time_zone from companion_private.agent_settings s
      join public.community_actors a on a.id = s.actor_id join public.social_twins t on t.id = a.social_twin_id
      where t.companion_id = p_companion order by s.revision desc limit 1), 'Asia/Shanghai')) < companion_private.life_hour() then 'NOT_DUE'
    when not exists(select 1 from companion_private.chat_messages h join companion_private.chats ch on ch.id = h.chat_id
      where ch.direct_companion_id = p_companion and h.companion_id is null and h.status = 'SENT'
        and h.shown_at > now() - interval '3 days') then 'NOT_DUE'
  end
$$;

-- API server, as itself: Companions whose day is to be written now ([{companionId, subject}]), those
-- never written first. Nothing while the switch is off or the server has no platform model.
create function public.life_due(p_limit integer, p_platform boolean)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('companionId', d.id, 'subject', d.subject) order by d.last_day nulls first, d.id), '[]')
  from (
    select c.id, o.auth_user_id as subject, (select max(l.day) from companion_private.companion_life l where l.companion_id = c.id) as last_day
    from public.companions c
    join public.owners o on o.id = c.owner_id and o.status = 'ACTIVE'
    join companion_private.chats ch on ch.direct_companion_id = c.id
    where p_platform and c.status = 'ACTIVE' and companion_private.feature_on('COMPANION_LIFE')
      and exists(select 1 from companion_private.chat_messages h where h.chat_id = ch.id and h.companion_id is null
        and h.status = 'SENT' and h.shown_at > now() - interval '3 days')
      and companion_private.life_refusal(c.id) is null
      and not exists(select 1 from companion_private.companion_life l where l.companion_id = c.id
        and l.day = companion_private.owner_today(c.id)
        and (l.status = 'DONE' or (l.status = 'WRITING' and l.tried_at > now() - interval '3 minutes')
          or (l.status = 'FAILED' and l.tried_at > now() - interval '1 hour')))
    order by 3 nulls first, c.id
    limit greatest(0, least(p_limit, 100))) d
$$;

-- API server, as the Owner: starts writing today's life of their Companion if it is due.
-- {status: WRITE, lifeId, claimId, day, companion, timeZone, ownerName, mood, recent: [{day, body}]
-- (the 3 days before, oldest first)}, or {status: OFF | OWN_MODEL | NOT_DUE | WRITING | DONE}.
create function public.life_begin(p_companion uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner(); c uuid := companion_private.owned_companion(p_companion);
  v_today date; l companion_private.companion_life%rowtype; v_refusal text; v_context jsonb;
begin
  perform companion_private.locked_companion(c);
  -- Attempts left hanging (any day, also while switched off) give back what they booked first.
  perform 1 from companion_private.companion_life where companion_id = c and status = 'WRITING' for update;
  perform companion_private.chat_abandon_compute(o, l2.compute_tx) from companion_private.companion_life l2
    where l2.companion_id = c and l2.status = 'WRITING' and l2.tried_at <= now() - interval '3 minutes';
  update companion_private.companion_life set status = 'FAILED', claim_id = null, compute_tx = null
    where companion_id = c and status = 'WRITING' and tried_at <= now() - interval '3 minutes';
  v_refusal := companion_private.life_refusal(c);
  if v_refusal is not null then return jsonb_build_object('status', v_refusal); end if;
  v_today := companion_private.owner_today(c);
  delete from companion_private.companion_life where companion_id = c and day < v_today - 7;
  select * into l from companion_private.companion_life where companion_id = c and day = v_today for update;
  if found then
    if l.status = 'DONE' then return jsonb_build_object('status', 'DONE'); end if;
    if l.status = 'WRITING' and l.tried_at > now() - interval '3 minutes' then return jsonb_build_object('status', 'WRITING'); end if;
    if l.status = 'FAILED' and l.tried_at > now() - interval '1 hour' then return jsonb_build_object('status', 'NOT_DUE'); end if;
    update companion_private.companion_life set status = 'WRITING', claim_id = gen_random_uuid(), compute_tx = null, tried_at = now()
      where id = l.id returning * into l;
  else
    insert into companion_private.companion_life(companion_id, day, status, claim_id)
      values (c, v_today, 'WRITING', gen_random_uuid()) returning * into l;
  end if;
  v_context := companion_private.chat_owner_context(o, c);
  return jsonb_build_object('status', 'WRITE', 'lifeId', l.id, 'claimId', l.claim_id, 'day', l.day,
    'companion', companion_private.chat_companion_json(c)
      || jsonb_build_object('identity', (select i.identity_document from public.companions x
        join public.companion_identities i on i.id = x.current_identity_version_id where x.id = c))
      || jsonb_build_object('settings', companion_private.chat_settings_json(companion_private.chat_settings_for(c))),
    'timeZone', v_context->'timeZone', 'ownerName', v_context->'ownerName', 'mood', v_context->'mood',
    'recent', coalesce((select jsonb_agg(jsonb_build_object('day', x.day, 'body', x.body) order by x.day)
      from companion_private.companion_life x where x.companion_id = c and x.status = 'DONE'
        and x.day < v_today and x.day >= v_today - 3), '[]'));
end $$;

-- The day's row of this Owner's Companion, locked; an empty row when it is none of theirs.
create function companion_private.life_for(p_life uuid)
returns companion_private.companion_life language plpgsql security definer set search_path='' as $$
declare l companion_private.companion_life%rowtype;
begin
  select x.* into l from companion_private.companion_life x join public.companions c on c.id = x.companion_id
    where x.id = p_life and c.owner_id = companion_private.chat_owner() for update of x;
  return l;
end $$;

-- API server, as the Owner: books the model call for a day being written (like diary_reserve).
create function public.life_reserve(p_life uuid, p_claim uuid, p_provider text, p_model text,
  p_pricing_version text, p_input_tokens bigint, p_output_tokens bigint, p_cost_minor bigint, p_trace text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare l companion_private.companion_life%rowtype; result jsonb;
begin
  l := companion_private.life_for(p_life);
  if l.id is null or l.status <> 'WRITING' or l.claim_id is distinct from p_claim then
    return jsonb_build_object('decision', 'STALE');
  end if;
  result := companion_private.compute_book(companion_private.chat_owner(), l.companion_id, 'LIFE_EVENT_EXPRESSION', 'COMPANION_LIFE', l.id,
    'LIFE', true, p_provider, p_model, p_pricing_version, p_input_tokens, p_output_tokens, p_cost_minor,
    'life/1', 'none', 'life/1', p_trace, 1, encode(sha256(convert_to(l.claim_id::text || ':LIFE','UTF8')), 'hex'));
  if result->>'decision' = 'RESERVED' then
    update companion_private.companion_life set compute_tx = (result->>'transactionId')::uuid where id = l.id;
  end if;
  return result;
end $$;

-- API server, as the Owner: keeps the day (p_body, 1 to 300 characters) or marks the attempt failed
-- (null). {accepted}: false when the attempt was already given up.
create function public.life_finish(p_life uuid, p_claim uuid, p_body text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare l companion_private.companion_life%rowtype; v_body text := btrim(p_body);
begin
  if p_body is not null and (v_body !~ '\S' or char_length(v_body) > 300) then
    raise exception using errcode='22023', message='invalid life';
  end if;
  l := companion_private.life_for(p_life);
  if l.id is null or l.status <> 'WRITING' or l.claim_id is distinct from p_claim then
    return jsonb_build_object('accepted', false);
  end if;
  perform companion_private.chat_abandon_compute(companion_private.chat_owner(), l.compute_tx);
  update companion_private.companion_life set status = case when p_body is null then 'FAILED' else 'DONE' end,
    body = v_body, claim_id = null, compute_tx = null, tried_at = now() where id = l.id;
  return jsonb_build_object('accepted', true);
end $$;

-- As in 0060, plus the model calls that write a Companion's day.
create or replace function public.chat_settle(p_transaction uuid, p_input_tokens bigint, p_output_tokens bigint, p_cost_minor bigint, p_ok boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner();
begin
  perform 1 from public.compute_transactions where id = p_transaction and owner_id = o
    and trigger_event_type in ('CHAT_MESSAGE', 'DIARY_ENTRY', 'COMMUNITY_POST', 'CHAT_MEMORY', 'COMPANION_LIFE') for update;
  if not found then raise exception using errcode='P0001', message='chat compute transaction not found'; end if;
  if (select status from public.compute_ledger_entries where transaction_id = p_transaction order by sequence desc limit 1) <> 'STARTED' then
    return jsonb_build_object('settled', false);
  end if;
  perform companion_private.settle_compute_transaction(o, p_transaction, p_input_tokens, p_output_tokens, p_cost_minor,
    case when p_ok then 'SUCCEEDED' else 'FAILED' end, case when p_ok then null else 'PROVIDER_ERROR' end, null);
  perform companion_private.wallet_close(p_transaction, case when p_ok then p_cost_minor end);
  return jsonb_build_object('settled', true);
end $$;

-- Today's and yesterday's life, newest first ([{day, body}]); [] while the switch is off.
create function companion_private.life_now(p_companion uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select case when not companion_private.feature_on('COMPANION_LIFE') then '[]'::jsonb else coalesce((
    select jsonb_agg(jsonb_build_object('day', l.day, 'body', l.body) order by l.day desc)
    from companion_private.companion_life l, companion_private.owner_today(p_companion) t(today)
    where l.companion_id = p_companion and l.status = 'DONE' and l.day <= today and l.day >= today - 1), '[]'::jsonb) end
$$;

-- As in 0126, plus `life` (today's and yesterday's). Every model call about the Companion gets this.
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
    'followUps', companion_private.follow_ups_due(p_companion),
    'life', companion_private.life_now(p_companion))
$$;

-- A deleted Companion's days go with it, and a day being written gives back what it booked.
create function companion_private.companion_life_forget()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  -- The rows before their ledger entries, the order life_finish takes them in.
  perform 1 from companion_private.companion_life where companion_id = new.id for update;
  perform companion_private.chat_abandon_compute(new.owner_id, l.compute_tx)
    from companion_private.companion_life l where l.companion_id = new.id and l.compute_tx is not null;
  delete from companion_private.companion_life where companion_id = new.id;
  return null;
end $$;
create trigger companions_life_forget after update of status on public.companions
  for each row when (new.status = 'DELETED') execute function companion_private.companion_life_forget();

revoke all on function companion_private.life_hour(), companion_private.life_refusal(uuid), public.life_due(integer, boolean),
  public.life_begin(uuid), companion_private.life_for(uuid),
  public.life_reserve(uuid, uuid, text, text, text, bigint, bigint, bigint, text), public.life_finish(uuid, uuid, text),
  companion_private.life_now(uuid), companion_private.companion_life_forget()
  from public, anon, authenticated;
-- Writing a Companion's day is the server's job: not reachable through Supabase's own REST API.
grant execute on function public.life_due(integer, boolean), public.life_begin(uuid),
  public.life_reserve(uuid, uuid, text, text, text, bigint, bigint, bigint, text), public.life_finish(uuid, uuid, text) to companion_api;

insert into companion_private.schema_migrations(name) values ('202612120127_companion_life');

commit;
