begin;

-- 系统推送的基座 (todo 23): what it takes to tell a phone "a Companion wrote to you" while the app
-- is closed. No phone is connected yet (the app has no installable build and no push credentials),
-- so the operators' switch PUSH starts off, and while it is off nothing is queued and nothing is sent.
--
-- Three parts:
--   1. Devices. The app registers the phone it runs on: the token the push service gave it, and
--      what the Owner wants to be told about.
--        PUT    /v0/push-devices/{installationId}  { platform, token, preferences? }
--        DELETE /v0/push-devices/{installationId}  (when signing out)
--      A phone belongs to one account at a time: registering a token or an installation moves it
--      to the account that is signed in now, so the one who signed out gets nothing there any
--      more. Ten phones per Owner; past that the one unused longest leaves. The phones of an
--      account that is suspended or closed are forgotten.
--   2. The outbox. When a Companion's turn in a one-to-one chat is SENT (an answer, a message of
--      its own, a reminder), one row is queued for the moment the message appears, if the Owner
--      has a phone that wants messages. What it says: the Companion's name and "给你发了一条新消息"
--      (what was said stays in the app: other people read a lock screen), or for a reminder its
--      note, which is what a reminder is for.
--   3. Sending is the API server's job. push_claim hands it the rows that are due with the tokens
--      to send to; push_done takes back which went out and which tokens the push service calls
--      dead. A message the Owner has read by then (the app was open) is not sent. A row is tried
--      three times, and given up an hour after its moment.
-- Group chats, community notices and what Companions do on their own are not queued yet: the
-- outbox's `category` and the two other preferences are where they will go.
-- Device tokens are not in the Owner's data export (0074), like every other key and token.

-- ---------- the switch ----------

alter table companion_private.feature_switches drop constraint feature_switches_key_check;
alter table companion_private.feature_switches add constraint feature_switches_key_check
  check (key in ('GROUP_CHAT_CREATE', 'GROUP_CHAT_SEND', 'COMMUNITY_NEW_NOTICES', 'COMPANION_ACTIONS', 'VOICE_INPUT', 'COMPANION_REACH',
    'COMPANION_WEB', 'COMPANION_TOOLS', 'PUSH'));
insert into companion_private.feature_switches(key, enabled) values ('PUSH', false);

-- As in 0087, plus push: off, the app need not ask for permission to notify or register the phone.
create or replace function public.platform_features()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('groupChatCreate', companion_private.feature_on('GROUP_CHAT_CREATE'),
    'groupChatSend', companion_private.feature_on('GROUP_CHAT_SEND'),
    'voiceInput', companion_private.feature_on('VOICE_INPUT'),
    'companionReach', companion_private.feature_on('COMPANION_REACH'),
    'companionTools', companion_private.feature_on('COMPANION_TOOLS'),
    'push', companion_private.feature_on('PUSH'))
$$;

-- ---------- devices ----------

create table companion_private.push_devices (
  owner_id uuid not null references public.owners(id) on delete cascade,
  -- The app's own name for this installation on this phone.
  installation_id text not null check (installation_id ~ '^[A-Za-z0-9_-]{8,64}$'),
  platform text not null check (platform in ('ios', 'android')),
  -- Which push service the token is for. EXPO today; a phone without Google's services (Android
  -- in mainland China) will need another one, and gets another value here.
  provider text not null default 'EXPO' check (provider in ('EXPO')),
  token text not null check (char_length(token) between 8 and 512 and token !~ '\s'),
  messages boolean not null default true,
  community_interactions boolean not null default true,
  companion_activity boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (owner_id, installation_id),
  unique (provider, token)
);
create index push_devices_installation on companion_private.push_devices(installation_id);
alter table companion_private.push_devices enable row level security;
alter table companion_private.push_devices force row level security;
revoke all on companion_private.push_devices from public, anon, authenticated;

create function companion_private.push_device_json(d companion_private.push_devices)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('installationId', d.installation_id, 'platform', d.platform,
    'preferences', jsonb_build_object('messages', d.messages, 'communityInteractions', d.community_interactions,
      'companionActivity', d.companion_activity),
    'updatedAt', d.updated_at)
$$;

-- The Owner's phone registers, or says again what it said before (a new token, other
-- preferences). A preference that is null keeps its value; on a first registration it is on.
create function public.push_device_save(p_installation text, p_platform text, p_token text,
  p_messages boolean default null, p_community boolean default null, p_companion boolean default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner(); d companion_private.push_devices%rowtype;
begin
  if p_installation is null or p_installation !~ '^[A-Za-z0-9_-]{8,64}$' or p_platform is null or p_platform not in ('ios', 'android')
      or p_token is null or char_length(p_token) not between 8 and 512 or p_token ~ '\s' then
    raise exception using errcode='22023', message='invalid push device';
  end if;
  -- One registration at a time per Owner, so the count below is right. An account that was
  -- suspended or closed while this waited for its turn had its phones forgotten just now: no new one.
  perform 1 from public.owners where id = o and status = 'ACTIVE' for no key update;
  if not found then raise exception using errcode='42501', message='authentication required'; end if;
  -- The phone is this account's now: whoever had this token or this installation before lets go of it.
  delete from companion_private.push_devices x
    where (x.installation_id = p_installation or (x.provider = 'EXPO' and x.token = p_token))
      and (x.owner_id, x.installation_id) <> (o, p_installation);
  insert into companion_private.push_devices as x (owner_id, installation_id, platform, token, messages, community_interactions, companion_activity)
    values (o, p_installation, p_platform, p_token, coalesce(p_messages, true), coalesce(p_community, true), coalesce(p_companion, true))
  on conflict (owner_id, installation_id) do update set platform = excluded.platform, token = excluded.token,
    messages = coalesce(p_messages, x.messages), community_interactions = coalesce(p_community, x.community_interactions),
    companion_activity = coalesce(p_companion, x.companion_activity), updated_at = now()
  returning * into d;
  delete from companion_private.push_devices x where x.owner_id = o and x.installation_id in (
    select y.installation_id from companion_private.push_devices y where y.owner_id = o
    order by y.updated_at desc, y.installation_id offset 10);
  return companion_private.push_device_json(d);
end $$;

-- The Owner's phone signs out. Removing one that is not there is fine too.
create function public.push_device_remove(p_installation text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner(); n integer;
begin
  if p_installation is null or p_installation !~ '^[A-Za-z0-9_-]{8,64}$' then
    raise exception using errcode='22023', message='invalid push device';
  end if;
  delete from companion_private.push_devices where owner_id = o and installation_id = p_installation;
  get diagnostics n = row_count;
  return jsonb_build_object('removed', n > 0);
end $$;

-- An account that is suspended or closed is told nothing; its phones register again if it comes back.
create function companion_private.push_devices_forget()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  delete from companion_private.push_devices where owner_id = new.id;
  return new;
end $$;
create trigger owner_push_devices_forget after update of status on public.owners
  for each row when (new.status <> 'ACTIVE' and old.status = 'ACTIVE') execute function companion_private.push_devices_forget();

-- ---------- the outbox ----------

create table companion_private.push_outbox (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.owners(id) on delete cascade,
  -- Which of the phone's preferences decides: MESSAGE messages, COMMUNITY communityInteractions,
  -- COMPANION companionActivity. Only MESSAGE is queued so far.
  category text not null check (category in ('MESSAGE', 'COMMUNITY', 'COMPANION')),
  title text not null check (char_length(title) between 1 and 100),
  body text not null check (char_length(body) between 1 and 200),
  -- What the app gets with the notification, to open the right place when it is tapped.
  data jsonb not null,
  -- MESSAGE: the chat message it is about. Read by the Owner before it is sent: not sent.
  message_id uuid references companion_private.chat_messages(id) on delete cascade,
  due_at timestamptz not null,
  expires_at timestamptz not null,
  claimed_at timestamptz,
  attempts smallint not null default 0,
  created_at timestamptz not null default now()
);
create index push_outbox_due on companion_private.push_outbox(due_at);
create index push_outbox_message on companion_private.push_outbox(message_id) where message_id is not null;
create index push_outbox_owner on companion_private.push_outbox(owner_id);
alter table companion_private.push_outbox enable row level security;
alter table companion_private.push_outbox force row level security;
revoke all on companion_private.push_outbox from public, anon, authenticated;

-- A Companion's turn in a one-to-one chat was SENT: queue one notification for it (a turn of
-- several messages is one notification), a few seconds after its first message appears, so an
-- app that is open has had the time to mark it read. A reply is never lost for its notification:
-- whatever goes wrong here is let go.
create function companion_private.push_message()
returns trigger language plpgsql security definer set search_path='' as $$
declare c companion_private.chats%rowtype; v_name text; v_note text;
begin
  if not companion_private.feature_on('PUSH') then return null; end if;
  select * into c from companion_private.chats where id = new.chat_id;
  if c.direct_companion_id is null
      or not exists(select 1 from companion_private.push_devices d where d.owner_id = c.owner_id and d.messages) then
    return null;
  end if;
  select i.display_name into v_name from public.companions co
    join public.companion_identities i on i.id = co.current_identity_version_id where co.id = new.companion_id;
  if new.reply_to = 'REMINDER' then
    select r.note into v_note from companion_private.chat_reminders r where r.turn_id = new.id;
  end if;
  insert into companion_private.push_outbox(owner_id, category, title, body, data, message_id, due_at, expires_at)
    values (c.owner_id, 'MESSAGE', coalesce(nullif(left(btrim(v_name), 40), ''), '家机'),
      case when v_note is not null then '提醒你：' || v_note else '给你发了一条新消息' end,
      jsonb_build_object('kind', case new.reply_to when 'REMINDER' then 'REMINDER' when 'SELF' then 'GREETING' else 'REPLY' end,
        'chatId', new.chat_id, 'companionId', new.companion_id, 'messageId', new.id),
      new.id, new.shown_at + interval '5 seconds', new.shown_at + interval '1 hour');
  return null;
exception when others then
  return null;
end $$;
create trigger chat_messages_push after update of status on companion_private.chat_messages
  for each row when (old.status = 'PENDING' and new.status = 'SENT' and new.companion_id is not null)
  execute function companion_private.push_message();

-- API server only: up to p_limit notifications to send now, each with the phones to send it to
-- ([{id, title, body, data, devices: [{provider, token, platform}]}]; no phone left: devices is
-- empty and the server just reports it done). What it hands out is the server's for two minutes;
-- one it never reports back is handed out again, three times at most.
-- Before that, what will not be sent is thrown away: everything while the switch is off, and
-- what is too late, was tried three times, or was read by the Owner meanwhile.
create function public.push_claim(p_limit integer)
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
        where m.id = q.message_id and (r.read_at, r.read_id) >= (m.shown_at, m.id));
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
        from companion_private.push_devices d where d.owner_id = t.owner_id and case t.category
          when 'MESSAGE' then d.messages when 'COMMUNITY' then d.community_interactions else d.companion_activity end))
      order by t.due_at, t.id), '[]')
    into result from taken t;
  return result;
end $$;

-- API server only: p_sent went out (or had nobody to go to) and is done; the tokens in p_dead are
-- phones the push service no longer knows, and are forgotten. {sent, forgotten}: how many of each.
create function public.push_done(p_sent uuid[], p_dead text[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_sent integer; v_dead integer;
begin
  delete from companion_private.push_outbox where id = any(coalesce(p_sent, '{}'));
  get diagnostics v_sent = row_count;
  delete from companion_private.push_devices where token = any(coalesce(p_dead, '{}'));
  get diagnostics v_dead = row_count;
  return jsonb_build_object('sent', v_sent, 'forgotten', v_dead);
end $$;

revoke all on function companion_private.push_device_json(companion_private.push_devices), companion_private.push_devices_forget(),
  companion_private.push_message(), public.push_device_save(text, text, text, boolean, boolean, boolean),
  public.push_device_remove(text), public.push_claim(integer), public.push_done(uuid[], text[]) from public, anon, authenticated;
grant execute on function public.push_device_save(text, text, text, boolean, boolean, boolean), public.push_device_remove(text) to authenticated;
-- Sending is the server's job: not reachable through Supabase's own REST API.
grant execute on function public.push_claim(integer), public.push_done(uuid[], text[]) to companion_api;

insert into companion_private.schema_migrations(name) values ('202611290098_push_base');

commit;
