-- 1. A request of an Owner who exists writes nothing to know who they are: when the database takes no
--    writes (its disk is full), people can still read what they have.
-- 2. A phone's registration for notifications knows which sign-in it was made with, so that it can be
--    left out once that sign-in has been ended somewhere else.
-- 3. The database knows when it was last backed up, and the console says when that is too long ago.
begin;

-- ---------- 1. signing in without a write ----------

-- As in 0033, but it looks first and inserts only for somebody new.
create or replace function public.claim_owner()
returns uuid language plpgsql security definer set search_path='' as $$
declare uid uuid := (select auth.uid()); owner_id uuid; owner_status text;
begin
  if uid is null then raise exception using errcode='42501', message='authentication required'; end if;
  select id, status into owner_id, owner_status from public.owners where auth_user_id = uid;
  if not found then
    insert into public.owners(auth_user_id) values (uid) on conflict (auth_user_id) do nothing;
    select id, status into owner_id, owner_status from public.owners where auth_user_id = uid;
  end if;
  return case when owner_status = 'ACTIVE' then owner_id end;
end $$;

-- As in 0138, but a visit that cannot be written down keeps nobody out.
create or replace function public.owner_visit()
returns boolean language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner();
begin
  -- Almost every request ends here, with nothing written and nothing locked.
  if exists(select 1 from companion_private.owner_visits where owner_id = o and last_at > now() - interval '1 hour')
      or current_setting('transaction_read_only') = 'on' then return false; end if;
  insert into companion_private.owner_visits(owner_id) values (o) on conflict (owner_id) do update set last_at = now();
  return true;
end $$;

-- As in 0030, the same way: whoever asks for a page of the community is there already, but for the first time.
create or replace function companion_private.community_actor(p_kind text,p_id uuid)
returns public.community_actors language plpgsql security definer set search_path='' as $$
declare o public.owners%rowtype; t public.social_twins%rowtype; a public.community_actors%rowtype;
begin
  select * into o from public.owners where auth_user_id=(select auth.uid()) and status='ACTIVE';
  if not found then raise exception using errcode='42501',message='authentication required'; end if;
  if p_kind='OWNER' then
    if p_id is distinct from o.id then raise exception using errcode='P0001',message='actor not found'; end if;
    select * into a from public.community_actors where owner_id=o.id and kind='HUMAN';
    if not found then
      insert into public.community_actors(owner_id,kind) values(o.id,'HUMAN') on conflict do nothing;
      select * into a from public.community_actors where owner_id=o.id and kind='HUMAN';
    end if;
  elsif p_kind in ('COMPANION','SOCIAL_TWIN') then
    select st.* into t from public.social_twins st join public.companions c on c.id=st.companion_id
      where st.owner_id=o.id and c.owner_id=o.id and st.status<>'SUSPENDED'
        and c.status not in ('DELETED','QUARANTINED')
        and ((p_kind='COMPANION' and c.id=p_id) or (p_kind='SOCIAL_TWIN' and st.id=p_id));
    if not found then raise exception using errcode='P0001',message='actor not found'; end if;
    select * into a from public.community_actors where social_twin_id=t.id;
    if not found then
      insert into public.community_actors(owner_id,kind,social_twin_id) values(o.id,'AI',t.id) on conflict do nothing;
      select * into a from public.community_actors where social_twin_id=t.id;
    end if;
  else raise exception using errcode='22023',message='invalid actor kind';
  end if;
  return a;
end $$;

-- As in 0120, the same way.
create or replace function companion_private.dm_me()
returns uuid language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner(); me uuid := companion_private.owner_human_actor(o);
begin
  if not companion_private.feature_on('USER_DMS') then raise exception using errcode='55000', message='user dms off'; end if;
  if me is not null then return me; end if;
  insert into public.community_actors(owner_id, kind) values (o, 'HUMAN') on conflict do nothing;
  return companion_private.owner_human_actor(o);
end $$;

-- As in 0040, the same way.
create or replace function companion_private.chat_settings_for(p_companion uuid)
returns companion_private.chat_settings language plpgsql security definer set search_path='' as $$
declare s companion_private.chat_settings%rowtype;
begin
  if not companion_private.chat_companion_ok(companion_private.chat_owner(), p_companion) then
    raise exception using errcode='P0001', message='companion not found';
  end if;
  select * into s from companion_private.chat_settings where companion_id = p_companion;
  if not found then
    insert into companion_private.chat_settings(companion_id) values (p_companion) on conflict do nothing;
    select * into s from companion_private.chat_settings where companion_id = p_companion;
  end if;
  return s;
end $$;

-- As in 0045. Whoever changes the settings holds the row; where nothing can be written there is nothing to hold.
create or replace function companion_private.diary_settings_for(p_companion uuid)
returns companion_private.diary_settings language plpgsql security definer set search_path='' as $$
declare s companion_private.diary_settings%rowtype;
begin
  if not companion_private.chat_companion_ok(companion_private.chat_owner(), p_companion) then
    raise exception using errcode='P0001', message='companion not found';
  end if;
  if current_setting('transaction_read_only') = 'on' then
    select * into s from companion_private.diary_settings where companion_id = p_companion;
    if found then return s; end if;
  end if;
  insert into companion_private.diary_settings(companion_id) values (p_companion) on conflict do nothing;
  select * into s from companion_private.diary_settings where companion_id = p_companion for update;
  return s;
end $$;

-- As in 0046, the same way.
create or replace function companion_private.anniversary_for(p_companion uuid)
returns companion_private.anniversaries language plpgsql security definer set search_path='' as $$
declare s companion_private.anniversaries%rowtype;
begin
  if not companion_private.chat_companion_ok(companion_private.chat_owner(), p_companion) then
    raise exception using errcode='P0001', message='companion not found';
  end if;
  if current_setting('transaction_read_only') = 'on' then
    select * into s from companion_private.anniversaries where companion_id = p_companion;
    if found then return s; end if;
  end if;
  insert into companion_private.anniversaries(companion_id) values (p_companion) on conflict do nothing;
  select * into s from companion_private.anniversaries where companion_id = p_companion for update;
  return s;
end $$;

-- As in 0104, but a badge that cannot be written down now is given the next time.
create or replace function companion_private.badges_award(p_companion uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare n jsonb := companion_private.badge_numbers(p_companion);
begin
  if current_setting('transaction_read_only') = 'on' then return n; end if;
  insert into companion_private.companion_badges(companion_id, badge_id)
    select p_companion, b.id from companion_private.badges b
    where b.enabled and b.metric <> 'MANUAL' and (n->>b.metric)::integer >= b.threshold
    on conflict do nothing;
  return n;
end $$;

-- As in 0049, but listening to a message does not hold the chat (chat_for does): it only has to be the Owner's own.
create or replace function public.chat_audio_get(p_chat uuid, p_message uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare c companion_private.chats%rowtype; a companion_private.chat_audio%rowtype;
begin
  select * into c from companion_private.chats where id = p_chat and owner_id = companion_private.chat_owner();
  if not found then raise exception using errcode='P0001', message='chat not found'; end if;
  select x.* into a from companion_private.chat_audio x join companion_private.chat_messages m on m.id = x.message_id
    where m.id = p_message and m.chat_id = c.id and m.status = 'SENT' and m.shown_at <= now();
  if not found then raise exception using errcode='P0001', message='audio not found'; end if;
  return jsonb_build_object('mime', a.mime, 'durationMs', a.duration_ms, 'data', encode(a.bytes, 'base64'));
end $$;

-- ---------- 2. a phone's registration goes with its sign-in ----------

-- The Supabase session (auth.sessions) the phone was signed in with when it registered; null: not known (an older registration).
alter table companion_private.push_devices add column session_id uuid;

-- A registration names its sign-in after it is made (push_device_session). A server that does not (an older one, during a
-- deploy or after going back) must not leave the last one standing there, which may have ended since.
create function companion_private.push_device_registered()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  new.session_id := null;
  return new;
end $$;
create trigger push_device_registered before update of token on companion_private.push_devices
  for each row execute function companion_private.push_device_registered();

-- Whether that sign-in still stands. Changing the password ends the ones on the other phones, and so does
-- signing out everywhere: a phone somebody lost then gets no more notifications.
create function companion_private.push_signed_in(p_session uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select p_session is null or exists(select 1 from auth.sessions s where s.id = p_session)
$$;

-- The API server, right after push_device_save. It read the id from a token the sign-in service had just accepted.
create function public.push_device_session(p_installation text, p_session uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner();
begin
  update companion_private.push_devices set session_id = p_session where owner_id = o and installation_id = p_installation;
  return jsonb_build_object('signedIn', companion_private.push_signed_in(p_session));
end $$;

-- As in 0122, plus: one about 官方对话 is dropped once that was read, and a phone that muted the chat, or whose sign-in has
-- ended, is left out.
create or replace function public.push_claim(p_limit integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  if not companion_private.feature_on('PUSH') then
    delete from companion_private.push_outbox;
    return '[]'::jsonb;
  end if;
  delete from companion_private.push_outbox q
    where q.expires_at <= now()
      or (q.attempts >= 3 and q.claimed_at < now() - interval '2 minutes')
      or exists(select 1 from companion_private.chat_messages m
        join companion_private.chat_reads r on r.chat_id = m.chat_id and r.owner_id = q.owner_id
        where m.id = q.message_id and (r.read_at, r.read_id) >= (m.shown_at, m.id))
      or exists(select 1 from companion_private.dm_messages m
        join companion_private.dm_members mm on mm.conversation_id = m.conversation_id and mm.actor_id <> m.sender_id
        join companion_private.dm_conversations c on c.id = m.conversation_id
        where m.id = q.dm_message_id and (mm.read_at >= m.created_at or c.state = 'DECLINED'
          or companion_private.dm_blocked(m.sender_id, mm.actor_id) or not companion_private.feature_on('USER_DMS')))
      or (q.data->>'kind' = 'SUPPORT' and exists(select 1 from companion_private.feedback f
        where f.owner_id = q.owner_id and f.owner_read_at >= q.created_at));
  with due as (
    select q.id from companion_private.push_outbox q
    where q.due_at <= now() and q.attempts < 3 and (q.claimed_at is null or q.claimed_at < now() - interval '2 minutes')
    order by q.due_at, q.id limit greatest(0, least(coalesce(p_limit, 0), 100)) for update skip locked),
  taken as (
    update companion_private.push_outbox q set claimed_at = now(), attempts = q.attempts + 1 from due where q.id = due.id
    returning q.*)
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'body', t.body, 'data', t.data,
      'devices', (select coalesce(jsonb_agg(jsonb_build_object('provider', d.provider, 'token', d.token, 'platform', d.platform)
          order by d.installation_id), '[]')
        from companion_private.push_devices d where d.owner_id = t.owner_id and companion_private.push_signed_in(d.session_id) and case t.category
          when 'MESSAGE' then d.messages when 'COMMUNITY' then d.community_interactions else d.companion_activity end
          and (t.data->>'kind' = 'REMINDER' or coalesce(t.data->>'chatId', t.data->>'conversationId') is null
            or coalesce(t.data->>'chatId', t.data->>'conversationId')::uuid <> all(d.muted_chats))))
      order by t.due_at, t.id), '[]')
    into result from taken t;
  return result;
end $$;

revoke all on function companion_private.push_device_registered(), companion_private.push_signed_in(uuid), public.push_device_session(text, uuid) from public, anon, authenticated;
grant execute on function public.push_device_session(text, uuid) to companion_api;

-- ---------- 3. backups ----------

-- One row for each backup that was made and could be read back: backend/scripts/backup.sh adds it, as the database's administrator.
create table companion_private.backup_runs (
  at timestamptz primary key default now(),
  label text not null
);
alter table companion_private.backup_runs enable row level security;
alter table companion_private.backup_runs force row level security;
revoke all on companion_private.backup_runs from public, anon, authenticated;

-- For the console: the last backup, and since when they are noted here (none before that is no news).
create function companion_admin.backup_state()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('lastAt', (select max(b.at) from companion_private.backup_runs b),
    'since', (select m.applied_at from companion_private.schema_migrations m where m.name = '202612250154_sign_in_and_push_sessions'))
$$;
revoke all on function companion_admin.backup_state() from public, anon, authenticated;
grant execute on function companion_admin.backup_state() to companion_admin;

insert into companion_private.schema_migrations(name) values ('202612250154_sign_in_and_push_sessions');
commit;
