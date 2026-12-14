begin;

-- 主人自己的音色：音色克隆的底座。
--
-- An Owner gives a recording of someone speaking; the API server has the speech provider make a voice
-- of it (backend/src/chat/voices.ts, Cloner) and keeps here which voice that is. A Companion of that
-- Owner can then be given the voice like one of the catalog: its chat setting `voice` holds the id,
-- which reads "own-" and twelve hex digits and so fits the check that column already has.
--
--   - The operators' switch VOICE_CLONE starts off. While it is off no voice can be made; voices made
--     before stay usable and can be deleted.
--   - At most chat_quota.own_voices (2) per Owner: a provider's account holds only so many voices,
--     and each one is paid for when it first speaks.
--   - The recording is not kept anywhere here. What is kept: the name the Owner gave, the provider
--     and its id of the voice, and when the Owner declared they may use that voice (consented_at).
--   - Deleting: the row is marked REMOVED and the API server deletes the voice at the provider; only
--     then is the row gone (own_voice_forgotten). An Owner who closes the account has their voices
--     marked the same way. A row still REMOVED is a voice still to be deleted at the provider.
--   - Nothing is booked in the compute ledger for making a voice: what it costs and who pays is not
--     decided. Saying things in it is counted like every voice message (voice_usage_add).

-- ---------- the switch and the limit ----------

alter table companion_private.feature_switches drop constraint feature_switches_key_check;
alter table companion_private.feature_switches add constraint feature_switches_key_check
  check (key in ('GROUP_CHAT_CREATE', 'GROUP_CHAT_SEND', 'COMMUNITY_NEW_NOTICES', 'COMPANION_ACTIONS', 'VOICE_INPUT', 'COMPANION_REACH',
    'COMPANION_WEB', 'COMPANION_TOOLS', 'PUSH', 'COMPANION_MOOD', 'COVENANT_REQUIRED', 'COMPANION_WEATHER', 'COMPANION_SHARE', 'USER_DMS',
    'COMPANION_FOLLOW_UP', 'COMPANION_LIFE', 'ADULTS_ONLY', 'VOICE_CLONE'));
insert into companion_private.feature_switches(key, enabled) values ('VOICE_CLONE', false);

alter table companion_private.chat_quota
  add column own_voices integer not null default 2 check (own_voices between 0 and 100);

-- As in 0120, plus voiceClone.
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
    'companionWeather', companion_private.feature_on('COMPANION_WEATHER'),
    'userDms', companion_private.feature_on('USER_DMS'),
    'voiceClone', companion_private.feature_on('VOICE_CLONE'))
$$;

-- ---------- the voices ----------

create table companion_private.owner_voices (
  id text primary key check (id ~ '^own-[a-f0-9]{12}$'),
  owner_id uuid not null references public.owners(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 20),
  -- CLONING: the provider is being asked. READY: usable. REMOVED: to be deleted at the provider.
  status text not null check (status in ('CLONING', 'READY', 'REMOVED')),
  provider text check (provider ~ '^[a-z][a-z0-9-]{0,39}$'),
  provider_voice text check (char_length(provider_voice) between 1 and 256),
  consented_at timestamptz not null,
  created_at timestamptz not null default now(),
  removed_at timestamptz,
  check (status = 'CLONING' or (provider is not null and provider_voice is not null))
);
create index owner_voices_owner on companion_private.owner_voices(owner_id);
alter table companion_private.owner_voices enable row level security;
alter table companion_private.owner_voices force row level security;

-- The signed-in Owner's own voices, newest first: {"items": [{id, name, createdAt}], "limit": n, "cloning": on?}.
create function public.own_voices()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name, 'createdAt', v.created_at) order by v.created_at desc, v.id)
      from companion_private.owner_voices v where v.owner_id = o.id and v.status = 'READY'), '[]'::jsonb),
    'limit', q.own_voices,
    'cloning', companion_private.feature_on('VOICE_CLONE'))
  from (select companion_private.chat_owner() as id) o, companion_private.chat_quota q
$$;

-- Before the provider is asked (and paid): is one more voice allowed? Takes the place for it, {"id": "own-…"}.
-- p_consent: the Owner declared that they may use the voice in the recording; without it nothing is made.
create function public.voice_clone_begin(p_name text, p_consent boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner(); v_name text := btrim(coalesce(p_name, '')); v_id text;
begin
  if not companion_private.feature_on('VOICE_CLONE') then
    raise exception using errcode='55000', message='voice cloning is off';
  end if;
  if p_consent is not true or char_length(v_name) not between 1 and 20 or v_name ~ '[[:cntrl:]]' then
    raise exception using errcode='22023', message='invalid voice';
  end if;
  -- One at a time per Owner, so two requests cannot both fit under the limit.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('own-voice:' || o::text, 0));
  -- A clone that never finished (the server stopped in the middle) no longer holds a place.
  delete from companion_private.owner_voices where owner_id = o and status = 'CLONING' and created_at < now() - interval '10 minutes';
  if (select count(*) from companion_private.owner_voices where owner_id = o and status in ('CLONING', 'READY'))
      >= (select own_voices from companion_private.chat_quota) then
    raise exception using errcode='55000', message='voice limit reached';
  end if;
  v_id := 'own-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12);
  insert into companion_private.owner_voices(id, owner_id, name, status, consented_at) values (v_id, o, v_name, 'CLONING', now());
  return jsonb_build_object('id', v_id);
end $$;

-- The provider made the voice: {id, name, createdAt}.
create function public.voice_clone_finish(p_id text, p_provider text, p_provider_voice text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v companion_private.owner_voices%rowtype;
begin
  update companion_private.owner_voices set status = 'READY', provider = p_provider, provider_voice = p_provider_voice
    where id = p_id and owner_id = companion_private.chat_owner() and status = 'CLONING' returning * into v;
  if not found then raise exception using errcode='P0001', message='voice not found'; end if;
  return jsonb_build_object('id', v.id, 'name', v.name, 'createdAt', v.created_at);
end $$;

-- The provider did not make it: the place is given back.
create function public.voice_clone_fail(p_id text)
returns void language sql security definer set search_path='' as $$
  delete from companion_private.owner_voices where id = p_id and owner_id = companion_private.chat_owner() and status = 'CLONING'
$$;

-- What the speech provider needs to say something in one of the signed-in Owner's voices:
-- {"provider", "providerVoice"}, or null when it is not theirs or not usable (any more).
create function public.own_voice(p_id text)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('provider', v.provider, 'providerVoice', v.provider_voice)
  from companion_private.owner_voices v
  where v.id = p_id and v.owner_id = companion_private.chat_owner() and v.status = 'READY'
$$;

-- The Owner deletes a voice: it stops being usable at once, and what the provider is to delete comes
-- back, {"provider", "providerVoice"}. A Companion still set to it writes instead of speaking.
create function public.own_voice_remove(p_id text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v companion_private.owner_voices%rowtype;
begin
  update companion_private.owner_voices set status = 'REMOVED', removed_at = now()
    where id = p_id and owner_id = companion_private.chat_owner() and status = 'READY' returning * into v;
  if not found then raise exception using errcode='P0001', message='voice not found'; end if;
  return jsonb_build_object('provider', v.provider, 'providerVoice', v.provider_voice);
end $$;

-- The provider deleted it: nothing of the voice is left.
create function public.own_voice_forgotten(p_id text)
returns void language sql security definer set search_path='' as $$
  delete from companion_private.owner_voices where id = p_id and owner_id = companion_private.chat_owner() and status = 'REMOVED'
$$;

-- An Owner who closes the account: their voices are to be deleted at the provider too. A clone not
-- finished had made nothing there yet.
create function companion_private.owner_voices_forget()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  delete from companion_private.owner_voices where owner_id = new.id and status = 'CLONING';
  update companion_private.owner_voices set status = 'REMOVED', removed_at = now() where owner_id = new.id and status = 'READY';
  return null;
end $$;
create trigger owners_voices_forget after update of status on public.owners
  for each row when (new.status = 'DELETED') execute function companion_private.owner_voices_forget();

revoke all on function public.own_voices(), public.voice_clone_begin(text, boolean), public.voice_clone_finish(text, text, text),
  public.voice_clone_fail(text), public.own_voice(text), public.own_voice_remove(text), public.own_voice_forgotten(text),
  companion_private.owner_voices_forget() from public, anon, authenticated;
-- Making and deleting a voice goes through the speech provider, which only the API server talks to:
-- not reachable through Supabase's own REST API.
grant execute on function public.own_voices(), public.voice_clone_begin(text, boolean), public.voice_clone_finish(text, text, text),
  public.voice_clone_fail(text), public.own_voice(text), public.own_voice_remove(text), public.own_voice_forgotten(text) to companion_api;

insert into companion_private.schema_migrations(name) values ('202612140133_owner_voices');

commit;
