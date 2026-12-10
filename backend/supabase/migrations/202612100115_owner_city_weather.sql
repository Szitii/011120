begin;

-- 所在城市 and the weather there (issue #210).
--
-- The Owner picks a city in the app (GET /v0/cities searches Open-Meteo; the API server does that,
-- not the database). Only four things are kept: the name as picked, and the latitude, longitude
-- and time zone the search gave, which the weather call needs. Nothing else about where the
-- Owner is. PUT { city: null } forgets it; closing the account forgets it too.
--
-- While the operators' switch COMPANION_WEATHER is on (off at first, like every new thing that
-- calls out), chat_claim carries the city and the API server tells the Companion the weather
-- there now in one line next to the time. Off: the city is kept but nobody is told about it and
-- the search answers 503.

alter table companion_private.feature_switches drop constraint feature_switches_key_check;
alter table companion_private.feature_switches add constraint feature_switches_key_check
  check (key in ('GROUP_CHAT_CREATE', 'GROUP_CHAT_SEND', 'COMMUNITY_NEW_NOTICES', 'COMPANION_ACTIONS', 'VOICE_INPUT', 'COMPANION_REACH',
    'COMPANION_WEB', 'COMPANION_TOOLS', 'PUSH', 'COMPANION_MOOD', 'COVENANT_REQUIRED', 'COMPANION_WEATHER'));
insert into companion_private.feature_switches(key, enabled) values ('COMPANION_WEATHER', false);

-- As in 0101, plus companionWeather.
create or replace function public.platform_features()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('groupChatCreate', companion_private.feature_on('GROUP_CHAT_CREATE'),
    'groupChatSend', companion_private.feature_on('GROUP_CHAT_SEND'),
    'voiceInput', companion_private.feature_on('VOICE_INPUT'),
    'companionReach', companion_private.feature_on('COMPANION_REACH'),
    'companionTools', companion_private.feature_on('COMPANION_TOOLS'),
    'push', companion_private.feature_on('PUSH'),
    'companionMood', companion_private.feature_on('COMPANION_MOOD'),
    'covenantRequired', companion_private.feature_on('COVENANT_REQUIRED'),
    'companionWeather', companion_private.feature_on('COMPANION_WEATHER'))
$$;

create table companion_private.owner_cities (
  owner_id uuid primary key references public.owners(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40 and name ~ '\S'),
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  time_zone text not null check (char_length(time_zone) between 1 and 64),
  updated_at timestamptz not null default now()
);
alter table companion_private.owner_cities enable row level security;
alter table companion_private.owner_cities force row level security;
revoke all on companion_private.owner_cities from public, anon, authenticated;

-- A closed account's city goes (the rest of the account is kept on file, 0083).
create function companion_private.owner_city_forget()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  delete from companion_private.owner_cities where owner_id = new.id;
  return null;
end $$;
create trigger owners_city_forget after update of status on public.owners
  for each row when (new.status = 'DELETED' and old.status <> 'DELETED') execute function companion_private.owner_city_forget();

create function companion_private.owner_city_json(p_owner uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('name', name, 'latitude', latitude, 'longitude', longitude, 'timeZone', time_zone)
  from companion_private.owner_cities where owner_id = p_owner
$$;

-- GET /v0/owner/city: { city, updatedAt } (city null: none set).
create function public.owner_city_get()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('city', companion_private.owner_city_json(o),
    'updatedAt', (select updated_at from companion_private.owner_cities where owner_id = o))
  from (select companion_private.chat_owner() as o) x
$$;

-- PUT /v0/owner/city: sets it (p_name null: forgets it).
create function public.owner_city_set(p_name text, p_latitude double precision, p_longitude double precision, p_zone text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner(); v_name text := btrim(p_name);
begin
  if v_name is null then
    delete from companion_private.owner_cities where owner_id = o;
  elsif v_name !~ '\S' or char_length(v_name) > 40 or v_name ~ '[[:cntrl:]]'
    or p_latitude is null or p_latitude not between -90 and 90 or p_longitude is null or p_longitude not between -180 and 180
    or not exists (select 1 from pg_catalog.pg_timezone_names where name = p_zone) then
    raise exception using errcode='22023', message='invalid city';
  else
    insert into companion_private.owner_cities(owner_id, name, latitude, longitude, time_zone) values (o, v_name, p_latitude, p_longitude, p_zone)
      on conflict (owner_id) do update set name = excluded.name, latitude = excluded.latitude, longitude = excluded.longitude,
        time_zone = excluded.time_zone, updated_at = now();
  end if;
  return public.owner_city_get();
end $$;

-- As in 0103, plus the Owner's city while the switch COMPANION_WEATHER is on.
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
    'city', case when companion_private.feature_on('COMPANION_WEATHER') then companion_private.owner_city_json(p_owner) end)
$$;

-- As in 0113 (0103 plus comment likes in the community part), plus the Owner's city.
create or replace function public.account_export()
returns jsonb language plpgsql security definer set search_path='' as $$
declare e jsonb := public.account_export_base(); o uuid := companion_private.chat_owner();
begin
  if e is null then return null; end if; -- too many exports this hour
  e := jsonb_set(e, '{community}', coalesce((select jsonb_agg(x || jsonb_build_object(
      'comments', coalesce((select jsonb_agg(m - '{likeCount,likedByMe}'::text[] order by j)
        from jsonb_array_elements(x->'comments') with ordinality b(m, j)), '[]'),
      'likedCommentIds', coalesce((select jsonb_agg(l.comment_id order by l.created_at, l.comment_id)
        from public.community_comment_likes l where l.actor_id = (x->'profile'->>'id')::uuid), '[]')) order by i)
    from jsonb_array_elements(e->'community') with ordinality a(x, i)), '[]'));
  return jsonb_set(e, '{companions}', coalesce((select jsonb_agg(x || jsonb_build_object(
      'days', coalesce((select jsonb_agg(companion_private.day_json(d) order by d.day, d.created_at)
        from companion_private.companion_days d where d.companion_id = (x->>'id')::uuid), '[]'),
      'secretPhrase', (select jsonb_build_object('phrase', s.phrase, 'meaning', s.meaning, 'updatedAt', s.updated_at)
        from companion_private.companion_secrets s where s.companion_id = (x->>'id')::uuid)) order by i)
    from jsonb_array_elements(e->'companions') with ordinality a(x, i)), '[]'))
    || jsonb_build_object('covenantAccepted', coalesce((select jsonb_agg(jsonb_build_object('version', version, 'acceptedAt', accepted_at) order by version)
      from companion_private.covenant_acceptances where owner_id = o), '[]'),
      'ownerCity', companion_private.owner_city_json(o));
end $$;

revoke all on function companion_private.owner_city_forget(), companion_private.owner_city_json(uuid),
  public.owner_city_get(), public.owner_city_set(text, double precision, double precision, text)
  from public, anon, authenticated;
grant execute on function public.owner_city_get(), public.owner_city_set(text, double precision, double precision, text) to authenticated;

insert into companion_private.schema_migrations(name) values ('202612100115_owner_city_weather');

commit;
