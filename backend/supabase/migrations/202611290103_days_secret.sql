begin;

-- 纪念日、第一次、结婚和离婚、暗号 (2026-11-29, todo row 36).
--
--  * 在一起 stays the anniversary of 0046 (one date per Companion). Next to it, dated rows:
--      MARRIED  the Owner married this Companion on `day`; `ended_on` is the day they divorced.
--               At most one marriage runs at a time; after a divorce they may marry again.
--      CUSTOM   a day of the Owner's own with a title (at most 20 per Companion).
--  * Marriage and divorce are the Owner's alone: the Companion has no way to start either. A divorce
--    takes effect at once (the App asks once); nothing waits and nothing asks them to stay.
--  * "Firsts" are not stored: they are the dates of what is already there (the first message, home
--    action, voice message, diary entry and post).
--  * 暗号: one phrase and what it means, per Companion, told to it only in the one-to-one chat.
--  * The reply prompt gets the dates and (one-to-one) the phrase through chat_owner_context.
--  * The data export gets them too (and the community rules the Owner agreed to, 0101).

create table companion_private.companion_days (
  id uuid primary key default gen_random_uuid(),
  companion_id uuid not null references public.companions(id) on delete cascade,
  kind text not null check (kind in ('MARRIED', 'CUSTOM')),
  title text,
  day date not null check (day >= date '1900-01-01'),
  ended_on date,
  key_hash text check (key_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default now(),
  check ((kind = 'CUSTOM') = (title is not null)),
  check (title is null or (char_length(title) between 1 and 20 and title ~ '\S')),
  check (kind = 'MARRIED' or ended_on is null),
  check (ended_on is null or ended_on >= day),
  unique (companion_id, key_hash)
);
create unique index companion_days_married on companion_private.companion_days(companion_id) where kind = 'MARRIED' and ended_on is null;
create index companion_days_list on companion_private.companion_days(companion_id, day);
alter table companion_private.companion_days enable row level security;
alter table companion_private.companion_days force row level security;
revoke all on companion_private.companion_days from public, anon, authenticated;

create table companion_private.companion_secrets (
  companion_id uuid primary key references public.companions(id) on delete cascade,
  phrase text not null check (char_length(phrase) between 1 and 40 and phrase ~ '\S'),
  meaning text check (meaning is null or (char_length(meaning) between 1 and 200 and meaning ~ '\S')),
  updated_at timestamptz not null default now()
);
alter table companion_private.companion_secrets enable row level security;
alter table companion_private.companion_secrets force row level security;
revoke all on companion_private.companion_secrets from public, anon, authenticated;

-- A deleted Companion's days and phrase go with it (companion_delete keeps the row of the Companion).
create function companion_private.companion_days_forget()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  delete from companion_private.companion_days where companion_id = new.id;
  delete from companion_private.companion_secrets where companion_id = new.id;
  return null;
end $$;
create trigger companions_days_forget after update of status on public.companions
  for each row when (new.status = 'DELETED' and old.status <> 'DELETED') execute function companion_private.companion_days_forget();

create function companion_private.day_json(d companion_private.companion_days)
returns jsonb language sql immutable set search_path='' as $$
  select jsonb_build_object('id', d.id, 'kind', d.kind, 'title', d.title, 'date', d.day, 'endedOn', d.ended_on, 'createdAt', d.created_at)
$$;

-- The Owner's today for this Companion (the anniversary's time zone, or Shanghai; 0102).
create function companion_private.home_today(p_companion uuid)
returns date language sql stable security definer set search_path='' as $$
  select (now() at time zone companion_private.home_zone(p_companion))::date
$$;

-- Every date: 在一起, the dated rows (oldest first), the firsts, and today in the Owner's time zone.
create function public.days_list(p_companion uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare c uuid := companion_private.owned_companion(p_companion); z text := companion_private.home_zone(c);
  actor uuid := companion_private.companion_actor(c); chat uuid := (select id from companion_private.chats where direct_companion_id = c);
begin
  return jsonb_build_object(
    'today', (now() at time zone z)::date,
    'together', (select start_date from companion_private.anniversaries where companion_id = c),
    'items', coalesce((select jsonb_agg(companion_private.day_json(d) order by d.day, d.created_at)
      from companion_private.companion_days d where d.companion_id = c), '[]'),
    'firsts', coalesce((select jsonb_agg(jsonb_build_object('kind', k, 'date', (t at time zone z)::date) order by t)
      from (values
        ('FIRST_MESSAGE', (select min(created_at) from companion_private.chat_messages where chat_id = chat and companion_id is null and action is null)),
        ('FIRST_ACTION', (select min(created_at) from companion_private.chat_messages where chat_id = chat and companion_id is null and action is not null)),
        ('FIRST_VOICE', (select min(m.shown_at) from companion_private.chat_messages m join companion_private.chat_audio a on a.message_id = m.id
          where m.chat_id = chat and m.companion_id = c and m.status = 'SENT')),
        ('FIRST_DIARY', (select min(created_at) from companion_private.diary_entries where companion_id = c and status = 'DONE')),
        ('FIRST_POST', (select min(created_at) from public.community_posts where actor_id = actor and deleted_at is null))
      ) f(k, t) where t is not null), '[]'));
end $$;

-- A day of the Owner's own. The same key answers the first add; with other content it is a conflict.
create function public.day_add(p_companion uuid, p_title text, p_day date, p_key text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c uuid := companion_private.locked_companion(p_companion); v_title text := btrim(p_title); d companion_private.companion_days%rowtype;
begin
  if v_title is null or v_title !~ '\S' or char_length(v_title) > 20 or p_day is null or p_day < date '1900-01-01'
    or p_day > companion_private.home_today(c) + 3650 or p_key is null or p_key !~ '^[a-f0-9]{64}$' then
    raise exception using errcode='22023', message='invalid day';
  end if;
  select * into d from companion_private.companion_days where companion_id = c and key_hash = p_key;
  if found then
    if d.title is distinct from v_title or d.day <> p_day then raise exception using errcode='23505', message='idempotency conflict'; end if;
    return companion_private.day_json(d);
  end if;
  if (select count(*) from companion_private.companion_days where companion_id = c and kind = 'CUSTOM') >= 20 then
    raise exception using errcode='55000', message='day limit reached';
  end if;
  insert into companion_private.companion_days(companion_id, kind, title, day, key_hash) values (c, 'CUSTOM', v_title, p_day, p_key) returning * into d;
  return companion_private.day_json(d);
end $$;

-- Deletes a day of the Owner's own. A marriage is not deleted: a divorce ends it and both stay.
create function public.day_delete(p_companion uuid, p_day uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c uuid := companion_private.owned_companion(p_companion);
begin
  delete from companion_private.companion_days where id = p_day and companion_id = c and kind = 'CUSTOM';
  if not found then raise exception using errcode='P0001', message='day not found'; end if;
  return jsonb_build_object('deleted', true);
end $$;

-- The Owner marries this Companion on p_day (not after today). Asking again for the same day while
-- married answers the same marriage; married on another day is a conflict.
create function public.marry(p_companion uuid, p_day date)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c uuid := companion_private.locked_companion(p_companion); d companion_private.companion_days%rowtype;
begin
  if p_day is null or p_day < date '1900-01-01' or p_day > companion_private.home_today(c) then
    raise exception using errcode='22023', message='invalid day';
  end if;
  select * into d from companion_private.companion_days where companion_id = c and kind = 'MARRIED' and ended_on is null;
  if found then
    if d.day <> p_day then raise exception using errcode='55000', message='already married'; end if;
    return companion_private.day_json(d);
  end if;
  if exists(select 1 from companion_private.companion_days where companion_id = c and kind = 'MARRIED' and ended_on > p_day) then
    raise exception using errcode='22023', message='invalid day';
  end if;
  insert into companion_private.companion_days(companion_id, kind, day) values (c, 'MARRIED', p_day) returning * into d;
  return companion_private.day_json(d);
end $$;

-- The Owner divorces this Companion, today. At once; nothing to undo but marrying again.
create function public.divorce(p_companion uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c uuid := companion_private.locked_companion(p_companion); d companion_private.companion_days%rowtype;
begin
  update companion_private.companion_days set ended_on = greatest(day, companion_private.home_today(c))
    where companion_id = c and kind = 'MARRIED' and ended_on is null returning * into d;
  if not found then raise exception using errcode='55000', message='not married'; end if;
  return companion_private.day_json(d);
end $$;

create function public.secret_get(p_companion uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('phrase', s.phrase, 'meaning', s.meaning, 'updatedAt', s.updated_at)
  from (select companion_private.owned_companion(p_companion) as c) x
  left join companion_private.companion_secrets s on s.companion_id = x.c
$$;

-- Sets the phrase (null: forgets it).
create function public.secret_set(p_companion uuid, p_phrase text, p_meaning text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c uuid := companion_private.locked_companion(p_companion); v_phrase text := btrim(p_phrase); v_meaning text := nullif(btrim(p_meaning), '');
begin
  if v_phrase is null then
    delete from companion_private.companion_secrets where companion_id = c;
  elsif v_phrase !~ '\S' or char_length(v_phrase) > 40 or char_length(v_meaning) > 200 then
    raise exception using errcode='22023', message='invalid secret';
  else
    insert into companion_private.companion_secrets(companion_id, phrase, meaning) values (c, v_phrase, v_meaning)
      on conflict (companion_id) do update set phrase = excluded.phrase, meaning = excluded.meaning, updated_at = now();
  end if;
  return public.secret_get(c);
end $$;

-- As in 0099, plus days (在一起, the running marriage, the last divorce if not married again, the
-- Owner's own days) and the phrase. The API server tells the phrase only in a one-to-one chat.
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
    'secret', (select jsonb_build_object('phrase', phrase, 'meaning', meaning) from companion_private.companion_secrets where companion_id = p_companion))
$$;

-- The data export: the 0090 export, plus each Companion's days and phrase and the community rules
-- the Owner agreed to. The earlier function is kept under another name and wrapped, so its long
-- body is not copied here; a later change to the export replaces account_export_base.
alter function public.account_export() rename to account_export_base;
revoke all on function public.account_export_base() from public, anon, authenticated;
create function public.account_export()
returns jsonb language plpgsql security definer set search_path='' as $$
declare e jsonb := public.account_export_base(); o uuid := companion_private.chat_owner();
begin
  if e is null then return null; end if; -- too many exports this hour
  return jsonb_set(e, '{companions}', coalesce((select jsonb_agg(x || jsonb_build_object(
      'days', coalesce((select jsonb_agg(companion_private.day_json(d) order by d.day, d.created_at)
        from companion_private.companion_days d where d.companion_id = (x->>'id')::uuid), '[]'),
      'secretPhrase', (select jsonb_build_object('phrase', s.phrase, 'meaning', s.meaning, 'updatedAt', s.updated_at)
        from companion_private.companion_secrets s where s.companion_id = (x->>'id')::uuid)) order by i)
    from jsonb_array_elements(e->'companions') with ordinality a(x, i)), '[]'))
    || jsonb_build_object('covenantAccepted', coalesce((select jsonb_agg(jsonb_build_object('version', version, 'acceptedAt', accepted_at) order by version)
      from companion_private.covenant_acceptances where owner_id = o), '[]'));
end $$;

revoke all on function companion_private.companion_days_forget(), companion_private.day_json(companion_private.companion_days),
  companion_private.home_today(uuid), public.days_list(uuid), public.day_add(uuid, text, date, text), public.day_delete(uuid, uuid),
  public.marry(uuid, date), public.divorce(uuid), public.secret_get(uuid), public.secret_set(uuid, text, text), public.account_export()
  from public, anon, authenticated;
grant execute on function public.days_list(uuid), public.day_add(uuid, text, date, text), public.day_delete(uuid, uuid),
  public.marry(uuid, date), public.divorce(uuid), public.secret_get(uuid), public.secret_set(uuid, text, text), public.account_export()
  to authenticated;

insert into companion_private.schema_migrations(name) values ('202611290103_days_secret');

commit;
