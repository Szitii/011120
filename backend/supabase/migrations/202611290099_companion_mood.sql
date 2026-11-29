begin;

-- 家机的心情 (todo 25): a mood that lasts a while and fades, instead of every reply starting from
-- nothing. Decided 2026-11-29.
--
--   - One current mood per Companion, no history: a word from a fixed list, how strong (1 有点,
--     2 plain, 3 很), why (at most 30 characters) and since when. 平静 is no mood at all.
--   - The Companion changes it itself, with a mark in a reply ([心情:很开心 主人升职了]); the API
--     server reads the mark and calls chat_mood_set once the reply is shown. No extra model call.
--   - It fades as time passes, worked out whenever it is read (no timer): a glad mood loses one
--     level every 4 hours (很开心 lasts about 12 hours), a bad one every 2 hours and is never
--     stronger than 2 (it lasts at most about 4 hours).
--   - The Owner staying away makes it sad, like a bad mood: 有点难过 after a day without a word in
--     the one-to-one chat, 难过 after three. It stays while the Owner is away, and once the Owner
--     is back it fades like any bad mood, from the moment they came back.
--   - What happened last counts: of the mood its replies set and the one the Owner's absence
--     brings, the more recent one is the mood.
-- The turn of a reply, the proactive greeting and the diary all get it through chat_owner_context
-- (`mood`, and `canFeel`: the Companion is told how to change it). The app reads it with
-- GET /v0/companions/{id}/mood. The operators' switch COMPANION_MOOD starts off; while it is off
-- there is no mood anywhere and marks are not kept.
-- Not in the Owner's data export: it lasts a day at most. It goes when the Companion is deleted.

-- ---------- the switch ----------

alter table companion_private.feature_switches drop constraint feature_switches_key_check;
alter table companion_private.feature_switches add constraint feature_switches_key_check
  check (key in ('GROUP_CHAT_CREATE', 'GROUP_CHAT_SEND', 'COMMUNITY_NEW_NOTICES', 'COMPANION_ACTIONS', 'VOICE_INPUT', 'COMPANION_REACH',
    'COMPANION_WEB', 'COMPANION_TOOLS', 'PUSH', 'COMPANION_MOOD'));
insert into companion_private.feature_switches(key, enabled) values ('COMPANION_MOOD', false);

-- As in 0098, plus companionMood: off, the app shows no mood.
create or replace function public.platform_features()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('groupChatCreate', companion_private.feature_on('GROUP_CHAT_CREATE'),
    'groupChatSend', companion_private.feature_on('GROUP_CHAT_SEND'),
    'voiceInput', companion_private.feature_on('VOICE_INPUT'),
    'companionReach', companion_private.feature_on('COMPANION_REACH'),
    'companionTools', companion_private.feature_on('COMPANION_TOOLS'),
    'push', companion_private.feature_on('PUSH'),
    'companionMood', companion_private.feature_on('COMPANION_MOOD'))
$$;

-- ---------- the mood ----------

create table companion_private.companion_moods (
  companion_id uuid primary key references public.companions(id) on delete cascade,
  mood text not null check (mood in ('开心', '兴奋', '害羞', '担心', '难过', '委屈', '生气')),
  strength smallint not null check (strength between 1 and 3 and (strength <= 2 or mood in ('开心', '兴奋', '害羞'))),
  cause text check (char_length(cause) between 1 and 30),
  since timestamptz not null default now()
);
alter table companion_private.companion_moods enable row level security;
alter table companion_private.companion_moods force row level security;
revoke all on companion_private.companion_moods from public, anon, authenticated;

-- How strong a mood still is (0 or less: it is gone): one level less every 4 hours, or every 2
-- for a bad one.
create function companion_private.mood_left(p_mood text, p_strength integer, p_since timestamptz)
returns integer language sql stable set search_path='' as $$
  select p_strength - floor(greatest(0, extract(epoch from now() - p_since))
    / case when p_mood in ('开心', '兴奋', '害羞') then 14400 else 7200 end)::integer
$$;

-- The Companion's mood now, or null: none (平静), or the switch is off. Callers check the Companion
-- is the Owner's.
create function companion_private.mood_now(p_companion uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare s companion_private.companion_moods%rowtype; last_at timestamptz; back_at timestamptz; away interval;
  best jsonb; best_since timestamptz := '-infinity'; level integer; left_now integer; v_since timestamptz;
begin
  if not companion_private.feature_on('COMPANION_MOOD') then return null; end if;
  -- The one its replies set.
  select * into s from companion_private.companion_moods where companion_id = p_companion;
  if found then
    left_now := companion_private.mood_left(s.mood, s.strength, s.since);
    if left_now > 0 then
      best := jsonb_build_object('mood', s.mood, 'strength', left_now, 'cause', s.cause, 'since', s.since);
      best_since := s.since;
    end if;
  end if;
  -- The Owner's last message (or action) in the one-to-one chat.
  select max(h.shown_at) into last_at from companion_private.chat_messages h join companion_private.chats c on c.id = h.chat_id
    where c.direct_companion_id = p_companion and h.companion_id is null and h.status = 'SENT';
  if last_at is null then return best; end if; -- the Owner never wrote: nobody has been away
  -- The Owner's latest return in the last 4 hours (a message a day or more after the one before
  -- it): what the Owner says after coming back does not end the sadness, time does.
  select q.at, q.at - q.prev into back_at, away
  from (select h.shown_at as at, (select max(p.shown_at) from companion_private.chat_messages p
      where p.chat_id = h.chat_id and p.companion_id is null and p.status = 'SENT' and p.shown_at < h.shown_at) as prev
    from companion_private.chat_messages h join companion_private.chats c on c.id = h.chat_id
    where c.direct_companion_id = p_companion and h.companion_id is null and h.status = 'SENT'
      and h.shown_at > now() - interval '4 hours') q
  where q.at - q.prev >= interval '1 day' order by q.at desc limit 1;
  if now() - last_at >= interval '1 day' then
    -- Away now: sad, more so after three days.
    level := case when now() - last_at >= interval '3 days' then 2 else 1 end;
    v_since := last_at + case level when 2 then interval '3 days' else interval '1 day' end;
    if v_since > best_since then
      best := jsonb_build_object('mood', '难过', 'strength', level,
        'cause', format('主人有 %s 天没来找我了', floor(extract(epoch from now() - last_at) / 86400)::integer), 'since', v_since);
    end if;
  elsif back_at is not null then
    -- Back after being away: the sadness fades from the moment the Owner came back.
    level := case when away >= interval '3 days' then 2 else 1 end;
    left_now := companion_private.mood_left('难过', level, back_at);
    if left_now > 0 and back_at > best_since then
      best := jsonb_build_object('mood', '难过', 'strength', left_now,
        'cause', format('主人隔了 %s 天才来找我', floor(extract(epoch from away) / 86400)::integer), 'since', back_at);
    end if;
  end if;
  return best;
end $$;

-- As in 0060, plus `mood` (the Companion's mood now) and `canFeel` (it may change it with a mark).
-- Every model call about the Companion gets this: a reply, a greeting, a diary.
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
    'canFeel', companion_private.feature_on('COMPANION_MOOD'))
$$;

-- The mood a shown reply (p_reply, the reply chat_claim handed out) set: p_mood one of the words,
-- or 平静 for none. A bad mood is kept at most at 2. Nothing is kept for a reply that is not a
-- Companion's shown message of the last 10 minutes in a chat of this Owner, or while the switch is off.
create function public.chat_mood_set(p_reply uuid, p_mood text, p_strength integer, p_cause text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_companion uuid; v_cause text := nullif(btrim(p_cause), '');
begin
  if p_mood is null or p_mood not in ('开心', '兴奋', '害羞', '担心', '难过', '委屈', '生气', '平静')
    or p_strength is null or p_strength not between 1 and 3 or char_length(v_cause) > 30 then
    raise exception using errcode='22023', message='invalid mood';
  end if;
  select h.companion_id into v_companion from companion_private.chat_messages h
    join companion_private.chats c on c.id = h.chat_id
    where h.id = p_reply and c.owner_id = companion_private.chat_owner() and h.companion_id is not null
      and h.status = 'SENT' and h.shown_at > now() - interval '10 minutes';
  if v_companion is null or not companion_private.feature_on('COMPANION_MOOD') then
    return jsonb_build_object('saved', false);
  end if;
  if p_mood = '平静' then
    delete from companion_private.companion_moods where companion_id = v_companion;
  else
    insert into companion_private.companion_moods(companion_id, mood, strength, cause, since)
      values (v_companion, p_mood, case when p_mood in ('开心', '兴奋', '害羞') then p_strength else least(p_strength, 2) end,
        v_cause, now())
      on conflict (companion_id) do update set mood = excluded.mood, strength = excluded.strength, cause = excluded.cause,
        since = excluded.since;
  end if;
  return jsonb_build_object('saved', true);
end $$;

-- For the app: { mood: { mood, strength, cause, since } | null }.
create function public.companion_mood(p_companion uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('mood', companion_private.mood_now(companion_private.owned_companion(p_companion)))
$$;

-- A deleted Companion's mood goes with it (companion_delete keeps the row of the Companion).
create function companion_private.companion_mood_forget()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  delete from companion_private.companion_moods where companion_id = new.id;
  return null;
end $$;
create trigger companions_mood_forget after update of status on public.companions
  for each row when (new.status = 'DELETED') execute function companion_private.companion_mood_forget();

revoke all on function companion_private.mood_left(text, integer, timestamptz), companion_private.mood_now(uuid),
  companion_private.companion_mood_forget(), public.chat_mood_set(uuid, text, integer, text), public.companion_mood(uuid)
  from public, anon, authenticated;
grant execute on function public.companion_mood(uuid) to authenticated;
-- Like chat_finish: only the API server, which read the mark.
grant execute on function public.chat_mood_set(uuid, text, integer, text) to companion_api;

insert into companion_private.schema_migrations(name) values ('202611290099_companion_mood');

commit;
