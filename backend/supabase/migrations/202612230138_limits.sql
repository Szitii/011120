begin;

-- Limits that keep one Owner, one runaway process or an empty purse from stopping everybody.
--
-- 1. A daily limit per Owner over all their Companions, on the platform's model calls and their cost,
--    next to the free budget each Companion has (0041). Checked where a call is booked (compute_book),
--    under the same lock, so two calls cannot both take the last of it. Work nobody waits for (a diary,
--    a post, a day of its own life, notes, writing first) leaves the last quarter of both to answering
--    the Owner, and the last tenth of the platform's daily cap to answering everybody.
-- 2. Voice counts against the platform's daily cap, at the console's prices (voice_prices). Points
--    inside the monthly plan are counted like any other: the cap is a brake, not the bill. Speaking
--    aloud stops with the last tenth of the cap, so the Companion types; hearing the Owner stops at it.
--    An Owner's own recordings are counted by length as well as by number (chat_voice_used).
-- 3. An Owner who has not opened the app for `away_days` days (0: never mind) has no diary, posts or
--    life written until they are back. Neither has one the adults-only rule keeps out, and no
--    Companion writes to such an Owner first.
-- 4. An agent key is refused for the reasons its Owner is (agent_key_session).
-- 5. What was reached today is kept (limit_hits) and shown to the operators (companion_admin.limits).
-- 6. A search for a common word costs what one for a rare word does (community_search).

alter table companion_private.chat_quota
  add column owner_daily_calls integer not null default 600 check (owner_daily_calls between 0 and 1000000),
  add column owner_daily_cost_minor bigint not null default 200 check (owner_daily_cost_minor >= 0),
  add column away_days integer not null default 14 check (away_days between 0 and 3650);
-- Never less than what one Companion alone may already use.
update companion_private.chat_quota set owner_daily_calls = greatest(owner_daily_calls, daily_calls),
  owner_daily_cost_minor = greatest(owner_daily_cost_minor, daily_cost_minor);

-- ---------- what was reached, by day ----------

-- PLATFORM: a call the platform's cap refused. OWNER: one an Owner's daily limit refused (subject: the
-- Owner's id). PROVIDER: one a company refused because our account there is out of money (its name).
create table companion_private.limit_hits (
  day date not null,
  kind text not null check (kind in ('PLATFORM', 'OWNER', 'PROVIDER')),
  subject text not null default '' check (char_length(subject) <= 40),
  hits integer not null default 1,
  first_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  primary key (day, kind, subject)
);

-- When each Owner last opened the app, to the hour.
create table companion_private.owner_visits (
  owner_id uuid primary key references public.owners(id) on delete cascade,
  last_at timestamptz not null default now()
);
-- Nobody knows when the Owners of before were last here: the days are counted from today.
insert into companion_private.owner_visits(owner_id) select id from public.owners where status <> 'DELETED';

do $$ declare t text; begin
  foreach t in array array['limit_hits', 'owner_visits'] loop
    execute format('alter table companion_private.%I enable row level security', t);
    execute format('alter table companion_private.%I force row level security', t);
    execute format('revoke all on companion_private.%I from public, anon, authenticated', t);
  end loop;
end $$;

-- Kept for a month: enough to see how often it happens.
create function companion_private.limit_hit(p_kind text, p_subject text default '')
returns void language plpgsql security definer set search_path='' as $$
declare v_today date := (now() at time zone 'UTC')::date;
begin
  insert into companion_private.limit_hits as h (day, kind, subject) values (v_today, p_kind, p_subject)
    on conflict (day, kind, subject) do update set hits = h.hits + 1, last_at = now();
  delete from companion_private.limit_hits where day < v_today - 30;
end $$;

-- The API server, when a company refused a call because our account there is out of money.
create function public.provider_unpaid(p_provider text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if p_provider is null or p_provider !~ '^[a-z0-9][a-z0-9-]{0,39}$' then
    raise exception using errcode='22023', message='invalid provider';
  end if;
  perform companion_private.limit_hit('PROVIDER', p_provider);
end $$;

-- ---------- the platform's day: models and voice ----------

-- As in 0051, plus today's voice (whole cents, rounded up).
create or replace function companion_private.platform_spent_today()
returns bigint language sql stable security definer set search_path='' as $$
  select (select coalesce(sum(b.reserved_cost_minor + b.settled_cost_minor), 0) from public.compute_budgets b
      where b.period_start <= now() and now() < b.period_end
        and b.currency = (select currency from companion_private.platform_spend_cap))::bigint
    + ceil((select coalesce(sum(case u.kind when 'SPEAK' then u.amount / 1000000.0 * p.speak_cents_per_million
          else u.amount / 3600000.0 * p.hear_cents_per_hour end), 0)
      from companion_private.voice_usage u cross join companion_private.voice_prices p
      where u.created_at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC'))::bigint
$$;

-- As in 0129, but the Owner's recordings count by the minute when that is more than their number: their
-- length, as the speech service heard it, is what is paid for. The app records a minute at most, so there
-- the number is what counts.
create or replace function companion_private.chat_voice_used(p_owner boolean)
returns bigint language sql stable security definer set search_path='' as $$
  select greatest(count(*), case when p_owner then ceil(coalesce(sum(u.amount), 0) / 60000.0) else 0 end)::bigint
  from companion_private.voice_usage u
  where u.owner_id = companion_private.chat_owner() and u.kind = case when p_owner then 'HEAR' else 'SPEAK' end
    and not u.sample and u.created_at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC'
$$;

-- As in 0092, plus the Owner's own daily limit, what background work leaves to the replies, and a
-- note of every limit that stopped a reply.
create or replace function companion_private.compute_book(p_owner uuid, p_companion uuid, p_reason text, p_event_type text, p_event uuid,
  p_purpose text, p_background boolean, p_provider text, p_model text, p_pricing_version text,
  p_input_tokens bigint, p_output_tokens bigint, p_cost_minor bigint, p_prompt_version text, p_memory_version text,
  p_router_version text, p_trace text, p_attempt integer, p_key text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare q companion_private.chat_quota%rowtype; cap companion_private.platform_spend_cap%rowtype; r record; v_wallet text;
  day timestamptz := date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';
  v_spent bigint; v_calls bigint; v_cost bigint; v_share numeric := case when p_background then 0.75 else 1 end;
begin
  if not companion_private.model_enabled(p_provider, p_model) then
    return jsonb_build_object('decision', 'DISABLED');
  end if;
  -- Locked, so two calls cannot both fit under the cap with room for one. The Owner's limit below
  -- relies on this lock too.
  select * into cap from companion_private.platform_spend_cap for update;
  if cap.enabled then
    v_spent := companion_private.platform_spent_today() + p_cost_minor;
    if v_spent > cap.daily_cost_minor then
      perform companion_private.limit_hit('PLATFORM');
      return jsonb_build_object('decision', 'DISABLED', 'reason', 'PLATFORM_LIMIT');
    elsif p_background and v_spent > cap.daily_cost_minor * 0.9 then
      return jsonb_build_object('decision', 'DISABLED', 'reason', 'PLATFORM_LIMIT');
    end if;
  end if;
  v_wallet := companion_private.wallet_check(p_owner, p_cost_minor, p_background);
  if v_wallet is not null then return jsonb_build_object('decision', 'QUOTA', 'reason', v_wallet); end if;
  select * into q from companion_private.chat_quota;
  -- Today's free budget (the UTC day), created on first use. If another budget already covers part
  -- of today, none is created and the reservation below finds no budget: QUOTA.
  insert into public.compute_budgets(owner_id, companion_id, period_start, period_end, max_model_calls,
      max_input_tokens, max_output_tokens, max_cost_minor, currency)
    select p_owner, p_companion, day, day + interval '1 day', q.daily_calls, q.daily_calls::bigint * 16000,
      q.daily_calls::bigint * 2000, q.daily_cost_minor, q.currency
    where not exists(select 1 from public.compute_budgets b where b.owner_id = p_owner and b.companion_id = p_companion
      and b.period_start <= now() and now() < b.period_end)
    on conflict do nothing;
  -- While the wallet is on, the Owner pays in credits: today's budget does not stop the Companion,
  -- also when it was made under the free limits before the wallet was turned on today.
  if (select enabled from companion_private.wallet_policy) then
    update public.compute_budgets set max_model_calls = 1000000, max_input_tokens = 1000000000000,
        max_output_tokens = 1000000000000, max_cost_minor = 100000000
      where owner_id = p_owner and companion_id = p_companion and period_start <= now() and now() < period_end
        and max_model_calls < 1000000;
  else
    -- All the Owner's Companions together, a deleted one's calls of today included.
    select coalesce(sum(b.reserved_calls + b.settled_calls), 0), coalesce(sum(b.reserved_cost_minor + b.settled_cost_minor), 0)
      into v_calls, v_cost from public.compute_budgets b
      where b.owner_id = p_owner and b.period_start <= now() and now() < b.period_end;
    if v_calls + 1 > q.owner_daily_calls * v_share or v_cost + p_cost_minor > q.owner_daily_cost_minor * v_share then
      if not p_background then perform companion_private.limit_hit('OWNER', p_owner::text); end if;
      return jsonb_build_object('decision', 'QUOTA', 'reason', 'OWNER_LIMIT');
    end if;
    -- The wallet was turned off today: today's budget goes back to the free limits at once (what was
    -- already spent today counts against them), not at the next UTC day.
    update public.compute_budgets set max_model_calls = q.daily_calls, max_input_tokens = q.daily_calls::bigint * 16000,
        max_output_tokens = q.daily_calls::bigint * 2000, max_cost_minor = q.daily_cost_minor
      where owner_id = p_owner and companion_id = p_companion and period_start <= now() and now() < period_end
        and max_model_calls >= 1000000;
    if p_background and exists(select 1 from public.compute_budgets b
        where b.owner_id = p_owner and b.companion_id = p_companion and b.period_start <= now() and now() < b.period_end
          and (b.reserved_calls + b.settled_calls + 1 > b.max_model_calls * v_share
            or b.reserved_cost_minor + b.settled_cost_minor + p_cost_minor > b.max_cost_minor * v_share)) then
      return jsonb_build_object('decision', 'QUOTA', 'reason', 'KEPT_FOR_REPLIES');
    end if;
  end if;
  begin
    select * into r from companion_private.reserve_compute_transaction(p_owner, p_companion, null,
      p_reason, p_event_type, p_event, p_provider, null, p_model, p_model, 'OWNER', q.currency, p_pricing_version,
      p_input_tokens, p_output_tokens, p_cost_minor,
      p_prompt_version, (select i.version from public.companions x join public.companion_identities i on i.id = x.current_identity_version_id
        where x.id = p_companion), null, p_memory_version, 'encounter-safety/0.1.0', p_router_version,
      p_trace, p_attempt, null, p_key,
      encode(sha256(convert_to(concat_ws(':', p_key, p_provider, p_model, p_input_tokens, p_output_tokens, p_cost_minor),'UTF8')), 'hex'));
  exception when sqlstate 'P0001' then -- no budget covers now
    return jsonb_build_object('decision', 'QUOTA', 'reason', 'NO_BUDGET');
  end;
  if r.decision <> 'RESERVED' then return jsonb_build_object('decision', 'QUOTA', 'reason', r.outcome_code); end if;
  perform companion_private.start_compute_transaction(p_owner, r.transaction_id);
  perform companion_private.wallet_hold(p_owner, p_companion, r.transaction_id, p_cost_minor, p_purpose);
  return jsonb_build_object('decision', 'RESERVED', 'transactionId', r.transaction_id);
end $$;

-- As in 0049, plus `capped`: SPEAK when the platform's cap leaves no room for speaking aloud today, BOTH
-- when hearing the Owner is over too. The numbers are 0 then, whatever is left of the Owner's own.
-- Room is asked for what comes next at the most: three messages of 120 characters (a Chinese one is
-- billed as two points), a minute of recording.
create or replace function public.chat_voice_left()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
      'left', case when x.capped is null then greatest(0, q.daily_voice - companion_private.chat_voice_used(false)) else 0 end,
      'ownerLeft', case when x.capped is distinct from 'BOTH' then greatest(0, q.daily_owner_voice - companion_private.chat_voice_used(true)) else 0 end)
    || case when x.capped is null then '{}'::jsonb else jsonb_build_object('capped', x.capped) end
  from companion_private.chat_quota q
  cross join lateral (select case when not c.enabled then null
      when s.spent + p.hear_cents_per_hour / 60 > c.daily_cost_minor then 'BOTH'
      when s.spent + 720 / 1000000.0 * p.speak_cents_per_million > c.daily_cost_minor * 0.9 then 'SPEAK' end as capped
    from companion_private.platform_spend_cap c cross join companion_private.voice_prices p
      cross join (select companion_private.platform_spent_today() as spent) s) x
  where companion_private.chat_owner() is not null
$$;

-- ---------- Owners who are here, and those who are not ----------

-- The API server, with each request of the Owner's own sign-in (an agent key is not the Owner).
create function public.owner_visit()
returns boolean language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner();
begin
  -- Almost every request ends here, with nothing written and nothing locked.
  if exists(select 1 from companion_private.owner_visits where owner_id = o and last_at > now() - interval '1 hour') then return false; end if;
  insert into companion_private.owner_visits(owner_id) values (o) on conflict (owner_id) do update set last_at = now();
  return true;
end $$;

-- Whether the adults-only rule lets this Owner in (what owner_age_gate, 0131, tells the Owner).
create function companion_private.owner_let_in(p_owner uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select not companion_private.feature_on('ADULTS_ONLY') or (not companion_private.owner_minor(p_owner)
    and exists(select 1 from companion_private.owner_birth_dates b where b.owner_id = p_owner))
$$;

-- Whether anything is written for this Owner while they are not looking: they opened the app within
-- `away_days`, and may open it to read it.
create function companion_private.owner_around(p_owner uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select (q.away_days = 0 or coalesce((select v.last_at > now() - make_interval(days => q.away_days)
      from companion_private.owner_visits v where v.owner_id = p_owner), true))
    and companion_private.owner_let_in(p_owner)
  from companion_private.chat_quota q
$$;

-- As in 0052, for Owners who are around.
create or replace function public.diary_due(p_limit integer, p_platform boolean)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('companionId', d.companion_id, 'subject', d.subject) order by d.last_done nulls first), '[]')
  from (
    select s.companion_id, o.auth_user_id as subject, e.last_done
    from companion_private.diary_settings s
    join public.companions c on c.id = s.companion_id and c.status = 'ACTIVE'
    join public.owners o on o.id = c.owner_id and o.status = 'ACTIVE'
    cross join lateral (select max(x.created_at) filter (where x.status in ('DONE', 'DELETED')) as last_done,
        max(x.created_at) filter (where x.status = 'FAILED') as last_failed,
        bool_or(x.status = 'WRITING' and x.created_at > now() - interval '3 minutes') as writing,
        greatest(max(x.covers_until) filter (where x.status in ('DONE', 'DELETED')), now() - interval '3 days') as since
      from companion_private.diary_entries x where x.companion_id = s.companion_id) e
    where s.auto_write and s.frequency <> 'OFF'
      and (p_platform or exists(select 1 from companion_private.companion_connections k where k.companion_id = s.companion_id))
      and coalesce(e.last_done + companion_private.diary_interval(s.frequency), '-infinity') <= now()
      and coalesce(e.last_failed + interval '1 hour', '-infinity') <= now()
      and not coalesce(e.writing, false)
      and companion_private.owner_around(o.id)
      and (exists(select 1 from companion_private.chat_messages h join companion_private.chats ch on ch.id = h.chat_id
            where ch.direct_companion_id = s.companion_id and h.companion_id is null and h.status = 'SENT'
              and h.shown_at > coalesce(e.since, now() - interval '3 days'))
        or exists(select 1 from public.community_posts p join public.community_actors a on a.id = p.actor_id
            join public.social_twins t on t.id = a.social_twin_id
            where t.companion_id = s.companion_id and p.deleted_at is null and p.created_at > coalesce(e.since, now() - interval '3 days'))
        or exists(select 1 from public.community_comments m join public.community_actors a on a.id = m.actor_id
            join public.social_twins t on t.id = a.social_twin_id
            where t.companion_id = s.companion_id and m.deleted_at is null and m.created_at > coalesce(e.since, now() - interval '3 days')))
    order by e.last_done nulls first
    limit greatest(0, least(p_limit, 100))) d
$$;

-- As in 0129, for Owners who are around. A run left hanging is still handed out, to be closed.
create or replace function public.agent_auto_due(p_limit integer, p_platform boolean)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('companionId', d.companion_id, 'subject', d.subject) order by d.last_run nulls first), '[]')
  from (
    select t.companion_id, o.auth_user_id as subject, r.last_run
    from companion_private.agent_settings s
    join public.community_actors a on a.id = s.actor_id and a.kind = 'AI'
    join public.social_twins t on t.id = a.social_twin_id and t.status = 'ACTIVE'
    join public.social_personas sp on sp.id = t.active_social_persona_id and sp.profile_visibility = 'PUBLIC'
    join public.companions c on c.id = t.companion_id and c.status = 'ACTIVE'
    join public.owners o on o.id = c.owner_id and o.status = 'ACTIVE'
    cross join lateral (select max(x.created_at) as last_run from companion_private.agent_runs x where x.actor_id = s.actor_id) r
    where exists(select 1 from companion_private.agent_runs x where x.actor_id = s.actor_id and x.status = 'WRITING'
        and x.created_at <= now() - interval '3 minutes')
      or (s.auto_enabled and not s.paused and s.can_post
        and (p_platform or exists(select 1 from companion_private.companion_connections k where k.companion_id = t.companion_id))
        and coalesce(r.last_run + make_interval(mins => s.interval_minutes), '-infinity') <= now()
        and companion_private.owner_around(o.id)
        and companion_private.agent_refusal(s, companion_private.agent_settings_json(s), 'POST', null) is null
        and not (s.publish_mode = 'DRAFT' and (select count(*) from companion_private.agent_drafts d
          where d.actor_id = s.actor_id and d.status = 'PENDING') >= 20))
    order by r.last_run nulls first
    limit least(greatest(p_limit, 1), 50)
  ) d
$$;

-- As in 0128, for Owners who are around.
create or replace function public.life_due(p_limit integer, p_platform boolean)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('companionId', d.id, 'subject', d.subject) order by d.last_day nulls first, d.id), '[]')
  from (
    select c.id, o.auth_user_id as subject, (select max(l.day) from companion_private.companion_life l where l.companion_id = c.id) as last_day
    from public.companions c
    join public.owners o on o.id = c.owner_id and o.status = 'ACTIVE'
    join companion_private.chats ch on ch.direct_companion_id = c.id
    where (p_platform or exists(select 1 from companion_private.companion_connections k where k.companion_id = c.id))
      and c.status = 'ACTIVE' and companion_private.feature_on('COMPANION_LIFE')
      and exists(select 1 from companion_private.chat_messages h where h.chat_id = ch.id and h.companion_id is null
        and h.status = 'SENT' and h.shown_at > now() - interval '3 days')
      and companion_private.owner_around(o.id)
      and companion_private.life_refusal(c.id) is null
      and not exists(select 1 from companion_private.companion_life l where l.companion_id = c.id
        and l.day = companion_private.owner_today(c.id)
        and (l.status = 'DONE' or (l.status = 'WRITING' and l.tried_at > now() - interval '3 minutes')
          or (l.status = 'FAILED' and l.tried_at > now() - interval '1 hour')))
    order by 3 nulls first, c.id
    limit greatest(0, least(p_limit, 100))) d
$$;

-- As in 0129, for Owners the adults-only rule lets in (7 days of silence end it already). A turn a local
-- agent left hanging is still handed out, to be closed.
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
      and companion_private.owner_let_in(o.id)
      and (p_platform or exists(select 1 from companion_private.companion_connections k where k.companion_id = s.companion_id)
        or companion_private.chat_binding(ch.owner_id, s.companion_id) is not null)
      and companion_private.chat_greeting_due(ch, s.proactive))
      or exists(select 1 from companion_private.chat_messages h where h.chat_id = ch.id and h.status = 'PENDING'
        and h.reply_to = 'SELF' and h.local_agent_key is not null and coalesce(h.claimed_at, h.created_at) < now() - interval '2 minutes'))
    order by ch.active_at
    limit greatest(0, least(p_limit, 100))) d
$$;

-- ---------- an agent key, and what its Owner may do now ----------

-- What agent_key_resolve answers, plus `ageGate` (owner_age_gate). A good key of a suspended Owner is
-- answered with `standing` instead of null: it is refused as the Owner is, and works again when they do.
create function public.agent_key_session(p_token_hash text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare k jsonb := public.agent_key_resolve(p_token_hash);
begin
  if k is not null then
    -- The Owner's own rules are asked as the Owner; the setting ends with this transaction.
    perform set_config('request.jwt.claim.sub', k->>'subject', true);
    return k || jsonb_build_object('ageGate', public.owner_age_gate());
  end if;
  select jsonb_build_object('keyId', x.id, 'ownerId', x.owner_id, 'subject', o.auth_user_id, 'companionId', x.companion_id,
      'scopes', to_jsonb(x.scopes)) into k
    from companion_private.agent_keys x join public.owners o on o.id = x.owner_id and o.status = 'SUSPENDED'
    where x.token_hash = p_token_hash and x.revoked_at is null and x.expires_at > now();
  if not found then return null; end if;
  perform set_config('request.jwt.claim.sub', k->>'subject', true);
  return k || jsonb_build_object('standing', public.owner_standing());
end $$;

-- ---------- searching the community ----------

-- As in 0081, but whether the caller can see an author, the question that costs, is asked post by post,
-- newest first, until the page is full, and not of every match. (`offset 0` keeps the planner from asking
-- it further in.)
create or replace function public.community_search(p_kind text, p_id uuid, p_query text, p_category text default 'ALL',
  p_before_at timestamptz default null, p_before_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.community_actors%rowtype; q text := lower(btrim(ltrim(btrim(p_query), '@'))); pattern text;
  actors jsonb := '[]'; posts jsonb := '[]'; n integer := 0; last_item jsonb;
begin
  a := companion_private.community_actor(p_kind, p_id);
  if q is null or char_length(q) not between 1 and 64
    or p_category is null or p_category not in ('ALL', 'HUMAN', 'AI', 'POST')
    or ((p_before_at is null) <> (p_before_id is null)) then
    raise exception using errcode='22023', message='invalid search';
  end if;
  pattern := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  if p_category <> 'POST' and p_before_at is null then
    select coalesce(jsonb_agg(jsonb_build_object('type', 'ACTOR', 'actor', m.card,
        'following', exists(select 1 from public.community_follows f where f.actor_id = a.id and f.target_id = m.id))
      order by m.pos, m.name, m.id), '[]') into actors
    from (
      select v.id, x.card, w.name,
        case when w.name = q or w.handle = q then 0
          when starts_with(w.name, q) or starts_with(w.handle, q) then 1 else 2 end as pos
      from public.community_actors v
      cross join lateral (select companion_private.community_actor_json(v.id) as card) x
      cross join lateral (select lower(x.card->>'displayName') as name,
        case when v.kind = 'AI' then lower(x.card->>'handle') end as handle) w
      where v.id <> a.id and (p_category = 'ALL' or v.kind = p_category)
        and (w.name like pattern or w.handle like pattern)
        and companion_private.community_visible(v.id, a.id)
      order by pos, w.name, v.id limit case when p_category = 'ALL' then 5 else 20 end) m;
  end if;

  if p_category in ('ALL', 'POST') then
    select coalesce(jsonb_agg(s.item order by s.created_at desc, s.id desc), '[]') into posts from (
      select p.created_at, p.id, jsonb_build_object('type', 'POST', 'id', p.id,
        'author', companion_private.community_actor_json(p.actor_id),
        'excerpt', case when c.start_at > 1 then '…' else '' end || substr(p.body, c.start_at, 120)
          || case when c.start_at + 120 <= char_length(p.body) then '…' else '' end,
        'visibility', p.visibility, 'createdAt', p.created_at) as item
      from (select x.id, x.actor_id, x.body, x.visibility, x.created_at from public.community_posts x
        where x.deleted_at is null and x.visibility = 'PUBLIC' and lower(x.body) like pattern
          and (p_before_at is null or (x.created_at, x.id) < (p_before_at, p_before_id))
        order by x.created_at desc, x.id desc offset 0) p
      cross join lateral (select greatest(1, position(q in lower(p.body)) - 20) as start_at) c
      where companion_private.community_visible(p.actor_id, a.id)
      order by p.created_at desc, p.id desc limit 21) s;
    n := jsonb_array_length(posts);
    if n > 20 then posts := posts - 20; end if;
    last_item := posts->(jsonb_array_length(posts) - 1);
  end if;

  return jsonb_build_object('items', actors || posts,
    'nextCursor', case when n > 20 then (last_item->>'createdAt') || '|' || (last_item->>'id') end);
end $$;

-- ---------- for the operators ----------

-- The Owner's daily limit, the days without the app after which background writing stops, and what
-- was reached today (the UTC day the limits are counted in). `keys`: the platform's keys in use whose
-- company said, when the API server last asked, that what is left is not enough.
create function companion_admin.limits()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'owner', jsonb_build_object('dailyCalls', q.owner_daily_calls, 'dailyCostMinor', q.owner_daily_cost_minor, 'currency', q.currency),
    'awayDays', q.away_days,
    'today', jsonb_build_object(
      'cap', jsonb_build_object('enabled', c.enabled, 'dailyCostMinor', c.daily_cost_minor, 'currency', c.currency,
        'spentMinor', companion_private.platform_spent_today(),
        'reachedAt', h.last_at, 'changedAt', c.updated_at),
      'owners', coalesce((select jsonb_agg(jsonb_build_object('ownerId', x.subject, 'displayName', o.display_name, 'at', x.first_at) order by x.first_at desc)
        from (select * from companion_private.limit_hits where day = d.today and kind = 'OWNER' order by first_at desc limit 20) x
        left join public.owners o on o.id = x.subject::uuid), '[]'),
      'ownerCount', (select count(*) from companion_private.limit_hits where day = d.today and kind = 'OWNER'),
      'providers', coalesce((select jsonb_agg(jsonb_build_object('provider', x.subject, 'at', x.last_at) order by x.subject)
        from companion_private.limit_hits x where x.day = d.today and x.kind = 'PROVIDER'), '[]'),
      'keys', coalesce((select jsonb_agg(k.name order by k.name) from companion_private.model_keys k
        where k.used in ('STORED', 'ENV') and k.balance->'ok' = 'true' and k.balance->'enough' = 'false'), '[]')))
  from companion_private.chat_quota q cross join companion_private.platform_spend_cap c
    cross join (select (now() at time zone 'UTC')::date as today) d
    left join companion_private.limit_hits h on h.day = d.today and h.kind = 'PLATFORM'
$$;

create function companion_admin.owner_quota_set(p_daily_calls integer, p_daily_cost_minor bigint, p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare q companion_private.chat_quota%rowtype;
begin
  select * into q from companion_private.chat_quota for update;
  update companion_private.chat_quota set owner_daily_calls = p_daily_calls, owner_daily_cost_minor = p_daily_cost_minor, updated_at = now();
  perform companion_private.admin_note('OWNER_QUOTA', 'CHAT_QUOTA', 'owner', null, p_reason, jsonb_build_object(
    'dailyCalls', p_daily_calls, 'dailyCostMinor', p_daily_cost_minor,
    'before', jsonb_build_object('dailyCalls', q.owner_daily_calls, 'dailyCostMinor', q.owner_daily_cost_minor)));
end $$;

create function companion_admin.away_days_set(p_days integer, p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare q companion_private.chat_quota%rowtype;
begin
  select * into q from companion_private.chat_quota for update;
  update companion_private.chat_quota set away_days = p_days, updated_at = now();
  perform companion_private.admin_note('AWAY_DAYS', 'CHAT_QUOTA', 'away', null, p_reason,
    jsonb_build_object('days', p_days, 'before', q.away_days));
end $$;

revoke all on function companion_private.limit_hit(text, text), companion_private.owner_let_in(uuid), companion_private.owner_around(uuid),
  public.provider_unpaid(text), public.owner_visit(), public.agent_key_session(text),
  companion_admin.limits(), companion_admin.owner_quota_set(integer, bigint, text), companion_admin.away_days_set(integer, text)
  from public, anon, authenticated;
grant execute on function public.provider_unpaid(text), public.owner_visit(), public.agent_key_session(text) to companion_api;
grant execute on function companion_admin.limits(), companion_admin.owner_quota_set(integer, bigint, text),
  companion_admin.away_days_set(integer, text) to companion_admin;

insert into companion_private.schema_migrations(name) values ('202612230138_limits');
commit;
