begin;

-- Unread counts, notifications for phones, what is due in the background, and pictures that could not be deleted.
-- Nothing changes its signature but push_device_save, chat_reach_due, chat_reminder_due, memory_due and life_due: each gets
-- a last parameter with a default, so the server before this one goes on calling them as it does.
--
-- Written in plpgsql where a function is called once per row: PostgreSQL 17 plans a `language sql` function with a
-- search_path of its own again on every call from another one, and never keeps the plan.

-- (if not exists: the community's functions need the first two as well.)
create index if not exists community_actors_owner on public.community_actors(owner_id);
create index if not exists community_notifications_unread on public.community_notifications(recipient_id) where read_at is null;
create index if not exists life_event_inbox_page on public.life_event_inbox(owner_id, created_at desc, id desc);
create index chats_direct_active on companion_private.chats(active_at) where direct_companion_id is not null;
create index companions_created on public.companions(created_at);
create index agent_runs_writing on companion_private.agent_runs(actor_id, created_at) where status = 'WRITING';

-- ---- Unread ----

-- From where the Owner has read, not from the first message on: chat_messages_chat starts there.
create or replace function companion_private.chat_unread(c companion_private.chats)
returns integer language plpgsql stable security definer set search_path='' as $$
declare v_at timestamptz; v_id uuid;
begin
  select r.read_at, r.read_id into v_at, v_id from companion_private.chat_reads r where r.chat_id = c.id and r.owner_id = c.owner_id;
  return (select count(*)::integer from companion_private.chat_messages x
    where x.chat_id = c.id and x.companion_id is not null and x.status in ('SENT', 'FAILED', 'BLOCKED') and x.shown_at <= now()
      and (x.shown_at, x.id) > (coalesce(v_at, '-infinity'), coalesce(v_id, '00000000-0000-0000-0000-000000000000')));
end $$;

-- Either has blocked the other, whichever of their identities did it. From the two people outwards, never over all blocks there are.
create or replace function companion_private.dm_blocked(p_a uuid, p_b uuid)
returns boolean language plpgsql stable security definer cost 500 set search_path='' as $$
declare a uuid; b uuid;
begin
  select owner_id into a from public.community_actors where id = p_a;
  select owner_id into b from public.community_actors where id = p_b;
  return exists(select 1 from public.community_actors x join public.community_blocks k on k.actor_id = x.id
      join public.community_actors y on y.id = k.target_id where x.owner_id = a and y.owner_id = b)
    or exists(select 1 from public.community_actors x join public.community_blocks k on k.actor_id = x.id
      join public.community_actors y on y.id = k.target_id where x.owner_id = b and y.owner_id = a);
end $$;

-- `blockedByMe`: why nothing can be sent, where that is the reader's own doing (any of their identities, any of the other
-- person's, as in dm_blocked). That the other one blocked them is not told.
create or replace function companion_private.dm_conversation_json(c companion_private.dm_conversations, p_me uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id', c.id, 'other', companion_private.dm_person_json(mm.other_id),
    'state', companion_private.dm_state(c, p_me), 'requestedByMe', c.state <> 'OPEN' and c.started_by = p_me,
    'canSend', companion_private.dm_can_send(c, p_me),
    'blockedByMe', exists(select 1 from public.community_actors x join public.community_blocks k on k.actor_id = x.id
      join public.community_actors y on y.id = k.target_id where x.owner_id = (select owner_id from public.community_actors where id = p_me)
        and y.owner_id = (select owner_id from public.community_actors where id = mm.other_id)),
    'unread', (select count(*) from companion_private.dm_messages m where m.conversation_id = c.id and m.sender_id <> p_me
      and m.created_at > coalesce(mm.read_at, '-infinity')),
    'lastMessage', (select companion_private.dm_message_json(m, p_me) from companion_private.dm_messages m
      where m.conversation_id = c.id order by m.created_at desc, m.id desc limit 1),
    'createdAt', c.created_at, 'updatedAt', c.last_at)
  from companion_private.dm_members mm where mm.conversation_id = c.id and mm.actor_id = p_me
$$;

-- `dms`: unread messages of the inbox. `dmRequests`: requests with something the Owner has not seen yet; one that was
-- opened stays in the list, waiting for an answer, but no longer in the number.
create or replace function companion_private.dm_badges(p_owner uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare me uuid := case when companion_private.feature_on('USER_DMS') then companion_private.owner_human_actor(p_owner) end;
begin
  return jsonb_build_object(
    'dms', (select count(*) from companion_private.dm_members mm
      join companion_private.dm_conversations c on c.id = mm.conversation_id
      join companion_private.dm_messages m on m.conversation_id = c.id and m.sender_id <> me and m.created_at > coalesce(mm.read_at, '-infinity')
      where mm.actor_id = me and (c.state = 'OPEN' or c.started_by = me)),
    -- Who is blocked is asked about these few only, not about every conversation there is.
    'dmRequests', (with asked as materialized (select mm.other_id from companion_private.dm_members mm
        join companion_private.dm_conversations c on c.id = mm.conversation_id
        where mm.actor_id = me and c.state = 'REQUEST' and c.started_by <> me
          and exists(select 1 from companion_private.dm_messages m where m.conversation_id = c.id and m.sender_id <> me
            and m.created_at > coalesce(mm.read_at, '-infinity')))
      select count(*) from asked where not companion_private.dm_blocked(me, other_id) and not companion_private.dm_minor_blocked(me, other_id)));
end $$;

-- As in 0120, but the community's unread notices are counted up to 100: the App writes 99+ above 99, and whether a
-- notice still counts (withdrawn, blocked, hidden) is asked one by one.
create or replace function public.home_badges()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner();
begin
  return jsonb_build_object(
    'chats', (select coalesce(sum(companion_private.chat_unread(c)), 0) from companion_private.chats c where c.owner_id = o),
    'ownerInbox', (select count(*) from public.life_event_inbox where owner_id = o and read_at is null),
    'community', coalesce((select jsonb_agg(jsonb_build_object(
        'actorKind', case when a.kind = 'HUMAN' then 'OWNER' else 'COMPANION' end,
        'actorId', coalesce(t.companion_id, a.owner_id),
        'unread', (select count(*) from (select 1 from public.community_notifications nt
          where nt.recipient_id = a.id and nt.read_at is null and companion_private.community_notice_shown(nt) limit 100) q))
      order by a.kind desc, a.created_at, a.id)
      from public.community_actors a
      left join public.social_twins t on t.id = a.social_twin_id
      left join public.companions co on co.id = t.companion_id
      where a.owner_id = o and (a.kind = 'HUMAN' or (t.status <> 'SUSPENDED' and co.status not in ('DELETED', 'QUARANTINED')))), '[]'),
    'feedback', (select count(*) from companion_private.feedback f where f.owner_id = o
      and exists(select 1 from companion_private.feedback_messages m
        where m.feedback_id = f.id and m.author <> 'OWNER' and m.created_at > f.owner_read_at)),
    'support', companion_private.support_unread(o)) || companion_private.dm_badges(o);
end $$;

-- ---- What is due in the background ----

create or replace function companion_private.owner_let_in(p_owner uuid)
returns boolean language plpgsql stable security definer set search_path='' as $$
begin
  if not companion_private.feature_on('ADULTS_ONLY') then return true; end if;
  return not companion_private.owner_minor(p_owner)
    and exists(select 1 from companion_private.owner_birth_dates b where b.owner_id = p_owner);
end $$;

-- The same, with the papers (owner_legal_gate): p_versions is what the server asks for now, null leaves them out.
create function companion_private.owner_let_in(p_owner uuid, p_versions jsonb)
returns boolean language plpgsql stable security definer set search_path='' as $$
begin
  if not companion_private.owner_let_in(p_owner) then return false; end if;
  if p_versions is null or not companion_private.feature_on('LEGAL_REQUIRED') then return true; end if;
  return not exists(select 1 from jsonb_each_text(p_versions) v where not exists(select 1 from companion_private.legal_acceptances a
    where a.owner_id = p_owner and a.document = v.key and a.version >= v.value::integer));
end $$;

create or replace function companion_private.owner_around(p_owner uuid)
returns boolean language plpgsql stable security definer set search_path='' as $$
begin
  if (select q.away_days > 0 and v.last_at <= now() - make_interval(days => q.away_days)
    from companion_private.chat_quota q, companion_private.owner_visits v where v.owner_id = p_owner) then return false; end if;
  return companion_private.owner_let_in(p_owner);
end $$;

create or replace function companion_private.chat_binding(p_owner uuid, p_companion uuid)
returns uuid language plpgsql stable security definer set search_path='' as $$
begin
  return (select k.id from companion_private.agent_keys k
    where k.owner_id = p_owner and k.companion_id = p_companion and k.revoked_at is null
      and k.scopes @> array['CHAT_RECEIVE','CHAT_REPLY']
    limit 1);
end $$;

create or replace function companion_private.memory_ready(p_chat uuid, p_since timestamptz, p_level text)
returns boolean language plpgsql stable security definer cost 1000 set search_path='' as $$
begin
  return (select p_level <> 'OFF' and x.said > 0 and (
      x.said >= case p_level when 'OFTEN' then k.memory_every_often else k.memory_every end
      or x.size >= k.memory_batch_chars
      or (x.words >= 20 and x.last_at < now() - make_interval(mins => k.memory_quiet_minutes)))
    from companion_private.chat_quota k, lateral (
      select count(*) filter (where h.companion_id is null) as said, coalesce(sum(char_length(h.body)), 0) as size,
        coalesce(sum(char_length(h.body)) filter (where h.companion_id is null), 0) as words, max(h.shown_at) as last_at
      from (select y.companion_id, y.body, y.shown_at from companion_private.chat_messages y
        where y.chat_id = p_chat and y.body is not null and y.status = 'SENT'
          and y.shown_at > coalesce(p_since, '-infinity') and y.shown_at <= now()
        order by y.shown_at, y.id limit 1000) h) x);
end $$;

-- What the timers ask for, every minute to every ten. With its switch off each answers before it looks at anything;
-- with it on they start from the chats that were used lately (chats_direct_active), not from every Companion there is.
-- p_versions: whether the Owner is let in (adults only, the papers) is asked before the first p_limit are taken, so the
-- list holds only what can be done now. due_let_in still has the last word.
drop function public.chat_reach_due(integer, boolean);
create function public.chat_reach_due(p_limit integer, p_platform boolean, p_versions jsonb default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not companion_private.feature_on('COMPANION_REACH') then return '[]'; end if;
  return (with wanted as (
      select ch.direct_companion_id as id, ch.active_at from companion_private.chats ch
      join companion_private.chat_settings s on s.companion_id = ch.direct_companion_id and s.proactive <> 'OFF'
      join public.companions c on c.id = s.companion_id and c.status = 'ACTIVE'
      join public.owners o on o.id = c.owner_id and o.status = 'ACTIVE'
      -- A chat is active no earlier than its Owner's last message, and nobody is written to after 7 days of silence.
      where ch.direct_companion_id is not null and ch.active_at > now() - interval '7 days'
        and companion_private.owner_let_in(o.id, p_versions)
        and (p_platform or exists(select 1 from companion_private.companion_connections k where k.companion_id = s.companion_id)
          or companion_private.chat_binding(ch.owner_id, s.companion_id) is not null)
        and companion_private.chat_greeting_due(ch, s.proactive)
      order by ch.active_at limit greatest(0, least(p_limit, 100))),
    -- A turn of its own that the Owner's agent never fetched: chat_reach_begin lets it go.
    hanging as (
      select ch.direct_companion_id as id, ch.active_at from companion_private.chat_messages h
      join companion_private.chats ch on ch.id = h.chat_id
      join companion_private.chat_settings s on s.companion_id = ch.direct_companion_id
      where h.status = 'PENDING' and h.local_agent_key is not null and h.reply_to = 'SELF'
        and coalesce(h.claimed_at, h.created_at) < now() - interval '2 minutes'
        and companion_private.owner_let_in(ch.owner_id, p_versions))
    select coalesce(jsonb_agg(jsonb_build_object('companionId', d.id, 'subject', d.subject) order by d.since), '[]')
    from (select c.id, o.auth_user_id as subject, q.active_at as since
      from (select * from wanted union select * from hanging) q
      join public.companions c on c.id = q.id and c.status = 'ACTIVE'
      join public.owners o on o.id = c.owner_id and o.status = 'ACTIVE'
      order by q.active_at limit greatest(0, least(p_limit, 100))) d);
end $$;

drop function public.chat_reminder_due(integer, boolean);
create function public.chat_reminder_due(p_limit integer, p_platform boolean, p_versions jsonb default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not companion_private.feature_on('COMPANION_REACH') then return '[]'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('companionId', d.companion_id, 'subject', d.subject) order by d.since), '[]')
    from (
      select r.companion_id, o.auth_user_id as subject, min(r.due_at) as since
      from companion_private.chat_reminders r
      join public.companions c on c.id = r.companion_id and c.status = 'ACTIVE'
      join public.owners o on o.id = c.owner_id and o.status = 'ACTIVE'
      where r.status = 'WAITING' and r.due_at <= now()
        and (r.turn_id is null or exists(select 1 from companion_private.chat_messages t where t.id = r.turn_id
          and t.status = 'PENDING' and coalesce(t.claimed_at, '-infinity') < now() - interval '2 minutes'))
      group by r.companion_id, o.id, o.auth_user_id
      having companion_private.owner_let_in(o.id, p_versions)
      order by min(r.due_at)
      limit greatest(0, least(p_limit, 100))) d);
end $$;

drop function public.memory_due(integer, boolean);
create function public.memory_due(p_limit integer, p_platform boolean, p_versions jsonb default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('companionId', d.id, 'subject', d.subject) order by d.active_at), '[]')
    from (
      select c.id, o.auth_user_id as subject, ch.active_at
      from companion_private.chats ch
      join public.companions c on c.id = ch.direct_companion_id and c.status = 'ACTIVE'
      join public.owners o on o.id = c.owner_id and o.status = 'ACTIVE'
      left join companion_private.companion_connections k on k.companion_id = c.id
      left join companion_private.chat_settings s on s.companion_id = c.id
      left join companion_private.memory_notes n on n.companion_id = c.id
      where ch.direct_companion_id is not null and ch.active_at > now() - interval '7 days'
        -- A chat is active no earlier than its Owner's last message: noted up to there, there is nothing to read.
        and (n.covers_until is null or n.covers_until < ch.active_at)
        and case when k.companion_id is null then p_platform else k.kind = 'BYOK' end
        and companion_private.chat_binding(ch.owner_id, c.id) is null
        and (n.claim_id is null or n.claimed_at < now() - interval '3 minutes')
        and (n.failed_at is null or n.failed_at < now() - interval '1 hour')
        and companion_private.owner_let_in(o.id, p_versions)
        and companion_private.memory_ready(ch.id, n.covers_until, coalesce(s.auto_memory, 'SOMETIMES'))
      order by ch.active_at
      limit greatest(0, least(p_limit, 100))) d);
end $$;

drop function public.life_due(integer, boolean);
create function public.life_due(p_limit integer, p_platform boolean, p_versions jsonb default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not companion_private.feature_on('COMPANION_LIFE') then return '[]'; end if;
  -- (materialized: life_refusal costs the most, and is asked about these only, not about every Companion.)
  return (with lately as materialized (
      select c.id, o.auth_user_id as subject, (select max(l.day) from companion_private.companion_life l where l.companion_id = c.id) as last_day
      from companion_private.chats ch
      join public.companions c on c.id = ch.direct_companion_id and c.status = 'ACTIVE'
      join public.owners o on o.id = c.owner_id and o.status = 'ACTIVE'
      where ch.direct_companion_id is not null and ch.active_at > now() - interval '3 days'
        and (p_platform or exists(select 1 from companion_private.companion_connections k where k.companion_id = c.id))
        and exists(select 1 from companion_private.chat_messages h where h.chat_id = ch.id and h.companion_id is null
          and h.status = 'SENT' and h.shown_at > now() - interval '3 days')
        and not exists(select 1 from companion_private.companion_life l where l.companion_id = c.id
          and l.day = companion_private.owner_today(c.id)
          and (l.status = 'DONE' or (l.status = 'WRITING' and l.tried_at > now() - interval '3 minutes')
            or (l.status = 'FAILED' and l.tried_at > now() - interval '1 hour')))
        and companion_private.owner_around(o.id)
        and companion_private.owner_let_in(o.id, p_versions))
    select coalesce(jsonb_agg(jsonb_build_object('companionId', d.id, 'subject', d.subject) order by d.last_day nulls first, d.id), '[]')
    from (select * from lately where companion_private.life_refusal(id) is null
      order by last_day nulls first, id
      limit greatest(0, least(p_limit, 100))) d);
end $$;

create or replace function public.chat_first_word_due(p_limit integer, p_platform boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if p_platform is not true or not companion_private.feature_on('COMPANION_GREETING') then return '[]'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('companionId', d.id, 'subject', d.subject) order by d.created_at), '[]')
    from (
      select c.id, o.auth_user_id as subject, c.created_at
      from public.companions c join public.owners o on o.id = c.owner_id and o.status = 'ACTIVE'
      where c.created_at between now() - interval '1 day' and now() - interval '2 minutes'
        and companion_private.first_word_wanted(c)
      order by c.created_at
      limit greatest(0, least(p_limit, 100))) d);
end $$;

-- ---- Notifications for phones ----

-- The chats and private conversations the Owner muted on this phone: nothing is sent for them, but a reminder is.
alter table companion_private.push_devices add column muted_chats uuid[] not null default '{}' check (cardinality(muted_chats) <= 200);

-- As in 0098, plus p_muted: null keeps what is stored, as with the preferences (an app that does not know it sends none).
drop function public.push_device_save(text, text, text, boolean, boolean, boolean);
create function public.push_device_save(p_installation text, p_platform text, p_token text,
  p_messages boolean default null, p_community boolean default null, p_companion boolean default null, p_muted uuid[] default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner(); d companion_private.push_devices%rowtype;
begin
  if p_installation is null or p_installation !~ '^[A-Za-z0-9_-]{8,64}$' or p_platform is null or p_platform not in ('ios', 'android')
      or p_token is null or char_length(p_token) not between 8 and 512 or p_token ~ '\s'
      or cardinality(p_muted) > 200 or array_position(p_muted, null) is not null then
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
  insert into companion_private.push_devices as x (owner_id, installation_id, platform, token, messages, community_interactions, companion_activity, muted_chats)
    values (o, p_installation, p_platform, p_token, coalesce(p_messages, true), coalesce(p_community, true), coalesce(p_companion, true), coalesce(p_muted, '{}'))
  on conflict (owner_id, installation_id) do update set platform = excluded.platform, token = excluded.token,
    messages = coalesce(p_messages, x.messages), community_interactions = coalesce(p_community, x.community_interactions),
    companion_activity = coalesce(p_companion, x.companion_activity), muted_chats = coalesce(p_muted, x.muted_chats), updated_at = now()
  returning * into d;
  delete from companion_private.push_devices x where x.owner_id = o and x.installation_id in (
    select y.installation_id from companion_private.push_devices y where y.owner_id = o
    order by y.updated_at desc, y.installation_id offset 10);
  return companion_private.push_device_json(d);
end $$;

-- Whoever is signed in: an account that signed out without a network is taken off the phone when the App sends this
-- with the next account's sign-in. The installation's name is random and known to that phone alone.
create or replace function public.push_device_remove(p_installation text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare n integer;
begin
  perform companion_private.chat_owner(); -- signed in at all
  if p_installation is null or p_installation !~ '^[A-Za-z0-9_-]{8,64}$' then
    raise exception using errcode='22023', message='invalid push device';
  end if;
  delete from companion_private.push_devices where installation_id = p_installation;
  get diagnostics n = row_count;
  return jsonb_build_object('removed', n > 0);
end $$;

-- 官方对话: the team answered or the system wrote. Never the words. A day, not an hour: an answer is worth
-- knowing in the morning too. As with push_message, what is written is never lost for its notification.
create function companion_private.push_support()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_owner uuid;
begin
  if not companion_private.feature_on('PUSH') then return null; end if;
  select owner_id into v_owner from companion_private.feedback where id = new.feedback_id;
  if not exists(select 1 from companion_private.push_devices d where d.owner_id = v_owner and d.messages) then return null; end if;
  insert into companion_private.push_outbox(owner_id, category, title, body, data, due_at, expires_at)
    values (v_owner, 'MESSAGE', '官方对话', case new.author when 'TEAM' then '客服回复了你' else '有一条系统通知' end,
      jsonb_build_object('kind', 'SUPPORT'), new.created_at + interval '5 seconds', new.created_at + interval '1 day');
  return null;
exception when others then
  return null;
end $$;
create trigger feedback_messages_push after insert on companion_private.feedback_messages
  for each row when (new.author <> 'OWNER') execute function companion_private.push_support();

-- ---- Pictures ----

-- As in 0144, but only what was left lying in the last day counts against the 40 (avatars: 30). A file nobody could
-- delete once stood in the way of every picture after it for good. The limits per hour stay.
create or replace function public.media_can_upload(p_name text)
returns boolean language sql stable security definer set search_path='' as $$
  select (public.media_own(p_name)
    and split_part(p_name, '/', 1) in (select v.id::text from companion_private.media_actors() v(id))
    and not exists(select 1 from companion_private.post_media m where m.object_name = p_name)
    and (select count(*) from companion_private.media_actors() v(id) join storage.objects f
      on f.bucket_id = 'media' and f.name like v.id::text || '/%' where f.created_at > now() - interval '1 hour') < 60
    and (select count(*) from companion_private.media_actors() v(id) join storage.objects f
      on f.bucket_id = 'media' and f.name like v.id::text || '/%' where f.created_at > now() - interval '1 day'
        and not exists(select 1 from companion_private.post_media m where m.object_name = f.name)) < 40)
  or (public.media_avatar_unused(p_name)
    and exists(select 1 from public.owners o where o.auth_user_id = (select auth.uid()) and o.status = 'ACTIVE')
    and (select count(*) filter (where not exists(select 1 from public.companions c where c.status = 'DELETED' and c.avatar = 'upload:' || substr(f.name, 8))
          and not public.media_avatar_kept(f.name)) < 30
        and count(*) filter (where f.created_at > now() - interval '1 hour') < 20
      from storage.objects f where f.bucket_id = 'media' and f.name like 'avatar/%' and f.created_at > now() - interval '1 day'
        and f.owner_id::text = (select auth.uid())::text))
  or (public.media_chat_unused(p_name)
    and exists(select 1 from public.owners o where o.auth_user_id = (select auth.uid()) and o.status = 'ACTIVE')
    and (select count(*) filter (where f.created_at > now() - interval '1 hour') < 60
        and count(*) filter (where not exists(select 1 from companion_private.chat_images i where i.object_name = f.name)) < 40
      from storage.objects f where f.bucket_id = 'media' and f.name like 'chat/%' and f.created_at > now() - interval '1 day'
        and f.owner_id::text = (select auth.uid())::text))
$$;

-- The Owner deleted a chat, a message or a Companion, and Storage did not take its pictures' deletion: their names wait
-- for the cleaner (media_trash_claim). Only the caller's own files, on no message and nobody's avatar.
create function public.media_trash_add(p_names text[])
returns integer language sql security definer set search_path='' as $$
  with kept as (insert into companion_private.media_trash(object_name) select f.name from storage.objects f
    where f.bucket_id = 'media' and f.name = any(p_names) and f.owner_id::text = (select auth.uid())::text
      and (public.media_chat_unused(f.name) or (public.media_avatar_unused(f.name) and not public.media_avatar_kept(f.name)))
    on conflict do nothing returning 1)
  select count(*)::integer from kept
$$;

-- As in 0139, and a chat picture that is on a message by now is left alone, like an avatar somebody wears.
create or replace function public.media_trash_claim(p_cleaner uuid, p_limit integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_names text[];
begin
  if p_cleaner is null or not exists(select 1 from auth.users u where u.id = p_cleaner)
      or exists(select 1 from public.owners o where o.auth_user_id = p_cleaner) then
    raise exception using errcode='22023', message='the media cleaner must be a sign-in that is no account in the app';
  end if;
  with due as (select t.object_name from companion_private.media_trash t
      where not exists(select 1 from companion_private.report_media h where h.object_name = t.object_name and h.held_until > now())
        and (t.opened_until is null or t.opened_until < now())
        and not (public.media_is_avatar(t.object_name) and not public.media_avatar_unused(t.object_name))
        and not (public.media_is_chat(t.object_name) and not public.media_chat_unused(t.object_name))
      order by t.queued_at, t.object_name limit greatest(1, least(p_limit, 500)) for update skip locked),
    opened as (update companion_private.media_trash t set opened_to = p_cleaner, opened_until = now() + interval '10 minutes'
      from due where t.object_name = due.object_name returning t.object_name)
  select array_agg(object_name) into v_names from opened;
  return coalesce(to_jsonb(v_names), '[]');
end $$;

revoke all on function companion_private.owner_let_in(uuid, jsonb), companion_private.push_support(),
  public.chat_reach_due(integer, boolean, jsonb), public.chat_reminder_due(integer, boolean, jsonb), public.memory_due(integer, boolean, jsonb),
  public.life_due(integer, boolean, jsonb), public.media_trash_add(text[]), public.push_device_save(text, text, text, boolean, boolean, boolean, uuid[]) from public, anon, authenticated;
grant execute on function public.chat_reach_due(integer, boolean, jsonb), public.chat_reminder_due(integer, boolean, jsonb), public.memory_due(integer, boolean, jsonb),
  public.life_due(integer, boolean, jsonb), public.media_trash_add(text[]) to companion_api;
grant execute on function public.push_device_save(text, text, text, boolean, boolean, boolean, uuid[]) to authenticated;

insert into companion_private.schema_migrations(name) values ('202612250151_unread_and_due');
commit;
