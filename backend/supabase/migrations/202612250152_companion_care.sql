begin;
-- First of all: the chat functions of the running server lock a chat and then read chat_quota, so the other order could deadlock with them.
lock table companion_private.chats in access exclusive mode;

-- 陪伴的细节: whose time it is, what may be noted down and when, and what a Companion on the Owner's own computer is left out of.
--
--  1. One clock (companion_zone) for the conversation, the diary, reminders and the Companion's own day: the one on the
--     Owner's phone, which the app now tells (owner_time_zone_set). It was the zone of the community settings, which a
--     Companion without a public profile does not have, else Shanghai.
--  2. What is said while 自动记忆 is off is never noted down, also not after it is switched on again, and a look that is
--     being written when it is switched off is given up.
--  3. An Owner can put a memory right (memory_update) instead of deleting it and writing it again.
--  4. A diary written in the background is written in the evening. It was due 20 hours after the last one, so each came four
--     hours earlier than the one before, round the clock.
--  5. While the Owner's own agent answers a Companion's one-to-one chat (chat_binding), the platform's model reads that chat
--     for no diary either, and writes no day of its own life. While that agent may post for it, the platform posts nothing.
--  6. The diary is told what the Owner's pictures show and how the last entry began. When the provider will not read what
--     it is told, it may be asked again with less of it (diary_reserve takes a step, like chat_reserve).
--  7. The week's number of messages leaves out taps on 互动 and recalled messages; at most 20 marriages are kept per
--     Companion, like the Owner's own days; the badge for a marriage is not on offer while the app has no way to marry.
--  8. and 9. Before 音色克隆 or 工具 may be switched on: making voices has a monthly limit, a voice the provider could not
--     delete at once is deleted later, a token is taken only while the switch is on and never goes to another address.
--  10. An Owner can read what their credits went for (wallet_entries_list), while the wallet (0051) is still off.

-- ---------- 1. one clock ----------

-- The time zone the Owner's phone is set to, as the app last told it.
create table companion_private.owner_time_zones (
  owner_id uuid primary key references public.owners(id) on delete cascade,
  time_zone text not null check (char_length(time_zone) between 1 and 64),
  updated_at timestamptz not null default now()
);
alter table companion_private.owner_time_zones enable row level security;
alter table companion_private.owner_time_zones force row level security;
revoke all on companion_private.owner_time_zones from public, anon, authenticated;

-- PUT /v0/owner/time-zone. The app tells it again and again: one that is there already writes nothing, and is not looked up.
create function public.owner_time_zone_set(p_time_zone text)
returns boolean language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner();
begin
  if exists(select 1 from companion_private.owner_time_zones where owner_id = o and time_zone = p_time_zone) then return false; end if;
  if not exists(select 1 from pg_catalog.pg_timezone_names where name = p_time_zone) then
    raise exception using errcode='22023', message='invalid time zone';
  end if;
  insert into companion_private.owner_time_zones(owner_id, time_zone) values (o, p_time_zone)
    on conflict (owner_id) do update set time_zone = excluded.time_zone, updated_at = now();
  return true;
end $$;
revoke all on function public.owner_time_zone_set(text) from public, anon, authenticated;
grant execute on function public.owner_time_zone_set(text) to companion_api;

-- The time zone a Companion lives in: the Owner's phone's; from an app that does not tell it, that of its community settings
-- once the Owner saved them, else the anniversary's once it was saved (both: the phone's, that day), else that of the Owner's
-- city, else Shanghai. Rows made by looking hold a default nobody chose (revision 1). Every zone was checked as it was saved.
-- (plpgsql keeps its plan: the functions that look for who is due ask for every Companion.)
create function companion_private.companion_zone(p_companion uuid)
returns text language plpgsql stable security definer set search_path='' as $$
begin
  return coalesce(
    (select z.time_zone from public.companions c join companion_private.owner_time_zones z on z.owner_id = c.owner_id where c.id = p_companion),
    (select s.time_zone from companion_private.agent_settings s
      join public.community_actors a on a.id = s.actor_id
      join public.social_twins t on t.id = a.social_twin_id
      where t.companion_id = p_companion and s.revision > 1 order by s.revision desc limit 1),
    (select n.time_zone from companion_private.anniversaries n where n.companion_id = p_companion and n.revision > 1),
    (select y.time_zone from public.companions c join companion_private.owner_cities y on y.owner_id = c.owner_id where c.id = p_companion),
    'Asia/Shanghai');
end $$;
revoke all on function companion_private.companion_zone(uuid) from public, anon, authenticated;

-- The clock of the days they keep and of the week. As in 0102, a saved anniversary's own, in which the app counts the days
-- together; but until one is saved it is that same clock, or the conversation would be told tomorrow's date for today.
create or replace function companion_private.home_zone(p_companion uuid)
returns text language sql stable security definer set search_path='' as $$
  select coalesce((select time_zone from companion_private.anniversaries where companion_id = p_companion and revision > 1),
    companion_private.companion_zone(p_companion))
$$;

-- As in 0126, on that clock.
create or replace function companion_private.owner_today(p_companion uuid)
returns date language sql stable security definer set search_path='' as $$
  select (now() at time zone companion_private.companion_zone(p_companion))::date
$$;

-- As in 0127, on that clock.
create or replace function companion_private.chat_owner_context(p_owner uuid, p_companion uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'timeZone', companion_private.companion_zone(p_companion),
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

-- As in 0128, on that clock, and OWN_MODEL too while the Owner's own agent answers its chat: that one has a life of its own.
create or replace function companion_private.life_refusal(p_companion uuid)
returns text language sql stable security definer set search_path='' as $$
  select case
    when not companion_private.feature_on('COMPANION_LIFE') then 'OFF'
    when exists(select 1 from companion_private.companion_connections k where k.companion_id = p_companion
      and (k.kind = 'EXTERNAL' or not coalesce((select s.own_key_life from companion_private.chat_settings s
        where s.companion_id = p_companion), false))) then 'OWN_MODEL'
    when (select companion_private.chat_binding(c.owner_id, c.id) from public.companions c where c.id = p_companion) is not null then 'OWN_MODEL'
    when extract(hour from now() at time zone companion_private.companion_zone(p_companion)) < companion_private.life_hour() then 'NOT_DUE'
    when not exists(select 1 from companion_private.chat_messages h join companion_private.chats ch on ch.id = h.chat_id
      where ch.direct_companion_id = p_companion and h.companion_id is null and h.status = 'SENT'
        and h.shown_at > now() - interval '3 days') then 'NOT_DUE'
  end
$$;

-- As in 0070, on that clock.
create or replace function companion_private.chat_greeting_due(c companion_private.chats, p_level text)
returns boolean language plpgsql stable security definer cost 1000 set search_path='' as $$
declare gap interval := case p_level when 'OFTEN' then interval '3 hours' else interval '8 hours' end;
  v_zone text; v_local timestamp; last_id uuid; last_at timestamptz;
begin
  if c.direct_companion_id is null or p_level is null or p_level not in ('SOMETIMES', 'OFTEN') then return false; end if;
  v_zone := companion_private.companion_zone(c.direct_companion_id);
  begin
    v_local := now() at time zone v_zone;
  exception when data_exception then -- a zone this server does not know
    v_zone := 'Asia/Shanghai';
    v_local := now() at time zone v_zone;
  end;
  -- By day only: not from 23:00, and not before 8:00 plus up to two hours, another minute for every chat and day.
  if extract(hour from v_local) >= 23 or extract(hour from v_local) * 60 + extract(minute from v_local)
      < 480 + ((hashtext(c.id::text || v_local::date::text) & 2147483647) % 120) then
    return false;
  end if;
  select h.id, h.shown_at into last_id, last_at from companion_private.chat_messages h
    where h.chat_id = c.id and h.companion_id is null and h.status = 'SENT' order by h.shown_at desc, h.id desc limit 1;
  -- The extra wait: 0 to 99 hundredths of the gap, the same every time for the same last message.
  if last_at is null or last_at < now() - interval '7 days'
    or last_at > now() - gap - gap * (((hashtext(last_id::text) & 2147483647) % 100) / 100.0) then return false; end if;
  -- Nothing waiting to be answered (a turn of its own that nobody wrote does not count: chat_reach_begin lets it go);
  -- nothing it wrote first, a reminder included, still unanswered; no attempt of its own within the gap.
  return not exists(select 1 from companion_private.chat_messages h where h.chat_id = c.id and h.status = 'PENDING'
      and not (h.reply_to = 'SELF' and coalesce(h.claimed_at, h.created_at) < now() - interval '2 minutes'))
    -- (The Owner's last message is at least a gap old here, and a turn is shown no earlier than it was
    -- queued: so all of this lies after that message or is still pending, and the chat's older
    -- messages are never read.)
    and not exists(select 1 from companion_private.chat_messages h where h.chat_id = c.id and h.shown_at > last_at
      and ((h.reply_to in ('SELF', 'REMINDER') and h.status = 'SENT') or (h.reply_to = 'SELF' and h.created_at > now() - gap)))
    and not exists(select 1 from companion_private.chat_messages h where h.chat_id = c.id and h.status = 'PENDING'
      and h.reply_to = 'SELF' and h.created_at > now() - gap)
    and (select count(*) from companion_private.chat_messages h where h.chat_id = c.id and h.reply_to = 'SELF'
        and h.status = 'SENT' and h.part = 1 and h.shown_at >= date_trunc('day', v_local) at time zone v_zone)
      < case p_level when 'OFTEN' then 2 else 1 end;
end $$;

-- As in 0090 (it is the first half of account_export since 0103), plus the time zone.
create or replace function public.account_export_base()
returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner(); v_wallet jsonb; v_from timestamptz;
begin
  -- One at a time per Owner, without waiting: requests sent together would each hold a connection
  -- while they queue. The count below is then safe from them too.
  if not pg_try_advisory_xact_lock(hashtextextended('account_export:' || o::text, 0)) then return null; end if;
  -- By actor: that is what the audit log is indexed on (the Owner is the actor of their own export).
  if (select count(*) from public.audit_events where actor_id = o and action = 'ACCOUNT_EXPORT'
      and occurred_at > now() - interval '1 hour') >= 5 then
    return null;
  end if;
  insert into public.audit_events(owner_id, actor_type, actor_id, action, target_type, target_id)
    values (o, 'OWNER', o, 'ACCOUNT_EXPORT', 'OWNER', o);
  v_wallet := public.wallet_get();
  -- The oldest moment the chats reach back to: the newest messages of all the Owner's chats, as
  -- many as fit the budget (a message counts as its characters plus 200 for what goes with it).
  select min(q.shown_at) into v_from from (
    select m.shown_at, row_number() over w as n, sum(coalesce(char_length(m.body), 0) + 200) over w as size
    from companion_private.chat_messages m join companion_private.chats ch on ch.id = m.chat_id
    where ch.owner_id = o and m.status = 'SENT' and m.shown_at <= now()
    window w as (order by m.shown_at desc, m.id desc)) q
  where q.n <= 20000 and q.size <= 3000000;
  return jsonb_build_object(
    'format', '011120-export/1',
    'exportedAt', now(),
    'owner', (select jsonb_build_object('id', w.id, 'createdAt', w.created_at,
        'timeZone', (select z.time_zone from companion_private.owner_time_zones z where z.owner_id = w.id),
        'profile', (select companion_private.community_actor_json(a.id) from public.community_actors a
          where a.owner_id = w.id and a.kind = 'HUMAN' limit 1))
      from public.owners w where w.id = o),
    'companions', coalesce((select jsonb_agg(jsonb_build_object(
        'id', c.id, 'displayName', i.display_name, 'status', c.status, 'createdAt', c.created_at, 'avatar', c.avatar,
        'personaVersion', i.version, 'persona', i.identity_document,
        'chatSettings', (select companion_private.chat_settings_json(s) from companion_private.chat_settings s where s.companion_id = c.id),
        'diarySettings', (select companion_private.diary_settings_json(s) from companion_private.diary_settings s where s.companion_id = c.id),
        'anniversary', (select companion_private.anniversary_json(s) from companion_private.anniversaries s where s.companion_id = c.id),
        'connection', companion_private.connection_json(c.id),
        'agentKeys', coalesce((select jsonb_agg(companion_private.agent_key_json(k) order by k.created_at, k.id)
          from companion_private.agent_keys k where k.companion_id = c.id), '[]'),
        'memories', coalesce((select jsonb_agg(companion_private.memory_json(m) order by m.created_at, m.id)
          from companion_private.companion_memories m where m.companion_id = c.id), '[]'),
        'worldEntries', coalesce((select jsonb_agg(companion_private.world_json(e) order by e.created_at, e.id)
          from companion_private.world_entries e where e.companion_id = c.id), '[]'),
        'ownSkills', coalesce((select jsonb_agg(companion_private.own_skill_json(k) order by k.created_at, k.id)
          from companion_private.own_skills k where k.companion_id = c.id), '[]'),
        -- The official skills it has on, of those still on offer.
        'officialSkills', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'title', k.title, 'summary', k.summary) order by k.position, k.title, k.id)
          from companion_private.companion_skills x join companion_private.skills k on k.id = x.skill_id
          where x.companion_id = c.id and k.enabled and k.author_id is null), '[]'),
        -- The skills from the shelf it has on, of those still there.
        'sharedSkills', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'title', k.title, 'summary', k.summary) order by x.created_at, k.id)
          from companion_private.companion_skills x join companion_private.skills k on k.id = x.skill_id
          where x.companion_id = c.id and k.author_id is not null and companion_private.skill_live(k)), '[]'),
        'reminders', coalesce((select jsonb_agg(companion_private.chat_reminder_json(r) order by r.due_at, r.id)
          from companion_private.chat_reminders r where r.companion_id = c.id and r.status <> 'CANCELLED'), '[]'),
        'diary', coalesce((select jsonb_agg(companion_private.diary_entry_json(e) order by e.created_at, e.id)
          from companion_private.diary_entries e where e.companion_id = c.id and e.status = 'DONE'), '[]'),
        'chat', (select jsonb_build_object('id', ch.id, 'createdAt', ch.created_at) || companion_private.export_messages(ch.id, v_from)
          from companion_private.chats ch where ch.owner_id = o and ch.direct_companion_id = c.id)
      ) order by c.created_at, c.id)
      from public.companions c left join public.companion_identities i on i.id = c.current_identity_version_id
      where c.owner_id = o and c.status <> 'DELETED'), '[]'),
    -- What the Owner handed in for the shelf, whatever became of it.
    'sharedSkills', coalesce((select jsonb_agg(companion_private.shared_skill_mine_json(k) order by k.created_at, k.id)
      from companion_private.skills k where k.author_id = o), '[]'),
    'groupChats', coalesce((select jsonb_agg(jsonb_build_object('id', ch.id, 'title', ch.title, 'createdAt', ch.created_at,
        'members', companion_private.chat_members_json(ch.id)) || companion_private.export_messages(ch.id, v_from) order by ch.created_at, ch.id)
      from companion_private.chats ch where ch.owner_id = o and ch.direct_companion_id is null), '[]'),
    -- The identities the app lists for the Owner (community_identities): their own, and those of
    -- Companions that are neither deleted nor taken out of the community.
    'community', coalesce((select jsonb_agg(jsonb_build_object(
        'profile', companion_private.community_actor_json(a.id),
        'companionId', t.companion_id,
        -- Its posts and comments as the app reads them, less what is about other people or about the reader.
        'posts', coalesce((select jsonb_agg(companion_private.community_post_json(p.id, a.id)
            - '{author,mentions,commentsCount,likeCount,likedByMe,bookmarkedByMe,canDelete}'::text[] order by p.created_at, p.id)
          from public.community_posts p where p.actor_id = a.id and p.deleted_at is null), '[]'),
        'comments', coalesce((select jsonb_agg(companion_private.community_comment_json(m.id, a.id)
            - '{author,mentions,replyTo,replyCount,canDelete}'::text[] order by m.created_at, m.id)
          from public.community_comments m where m.actor_id = a.id and m.deleted_at is null), '[]'),
        -- Who it follows, as the app's own list shows them: not a profile that went private, was
        -- suspended, or is on the other side of a block.
        'following', coalesce((select jsonb_agg(jsonb_build_object('since', f.created_at) || companion_private.community_actor_json(f.target_id)
            order by f.created_at, f.target_id)
          from public.community_follows f where f.actor_id = a.id and companion_private.community_visible(f.target_id, a.id)), '[]'),
        'likedPostIds', coalesce((select jsonb_agg(l.post_id order by l.created_at, l.post_id)
          from public.community_likes l where l.actor_id = a.id), '[]'),
        'bookmarkedPostIds', coalesce((select jsonb_agg(k.post_id order by k.created_at, k.post_id)
          from public.community_bookmarks k where k.actor_id = a.id), '[]')
      ) order by a.created_at, a.id)
      from public.community_actors a
      left join public.social_twins t on t.id = a.social_twin_id
      left join public.companions co on co.id = t.companion_id
      where a.owner_id = o and (a.kind = 'HUMAN' or (t.status <> 'SUSPENDED' and co.status not in ('DELETED', 'QUARANTINED')))), '[]'),
    'feedback', coalesce((select jsonb_agg(companion_private.feedback_json(f.id) order by f.created_at, f.id)
      from companion_private.feedback f where f.owner_id = o), '[]'),
    'wallet', v_wallet || jsonb_build_object(
      'entries', coalesce((select jsonb_agg(jsonb_build_object('at', e.created_at, 'kind', e.kind, 'purpose', e.purpose,
          'companionId', e.companion_id, 'freeCredits', e.delta_free, 'paidCredits', e.delta_paid) order by e.created_at, e.id)
        from (select x.* from companion_private.wallet_entries x where x.owner_id = o order by x.created_at desc, x.id desc limit 2000) e), '[]'),
      'entriesOmitted', greatest((select count(*) from companion_private.wallet_entries x where x.owner_id = o) - 2000, 0)));
end $$;

-- ---------- 2. nothing noted down that was said while 自动记忆 was off ----------

-- As in 0128. Switched on, the next look begins with what is said from now on. Switched off, a look being written is given
-- up: memory_auto_save refuses what it brings.
create or replace function public.chat_update_settings(p_companion uuid, p_group_activity text, p_companion_interaction text,
  p_model text, p_voice text, p_revision integer, p_owner_title text default null, p_auto_memory text default null,
  p_proactive text default null, p_reply_rules jsonb default null, p_own_key_life boolean default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s companion_private.chat_settings%rowtype; o uuid := companion_private.chat_owner();
  a companion_private.memory_notes%rowtype; v_was text;
begin
  -- Its notes before its settings, the order memory_auto_begin takes them in.
  if p_auto_memory is not null then a := companion_private.memory_notes_for(p_companion); end if;
  s := companion_private.chat_settings_for(p_companion);
  v_was := s.auto_memory;
  update companion_private.chat_settings set group_activity = p_group_activity,
    companion_interaction = p_companion_interaction, model = p_model, voice = p_voice,
    owner_title = case when p_owner_title is null then owner_title else nullif(btrim(p_owner_title), '') end,
    auto_memory = coalesce(p_auto_memory, auto_memory), proactive = coalesce(p_proactive, proactive),
    reply_rules = coalesce(p_reply_rules, reply_rules), own_key_life = coalesce(p_own_key_life, own_key_life),
    revision = revision + 1
  where companion_id = s.companion_id and revision = p_revision returning * into s;
  if not found then raise exception using errcode='23505', message='chat settings revision conflict'; end if;
  if v_was = 'OFF' and s.auto_memory <> 'OFF' then
    update companion_private.memory_notes set covers_until = greatest(covers_until, now()) where companion_id = s.companion_id;
  elsif s.auto_memory = 'OFF' and a.claim_id is not null then
    perform companion_private.chat_abandon_compute(o, a.compute_tx);
    update companion_private.memory_notes set claim_id = null, claimed_at = null, pending_until = null, compute_tx = null
      where companion_id = s.companion_id;
  end if;
  insert into public.audit_events(owner_id, companion_id, actor_type, actor_id, action, target_type, target_id)
    values (o, s.companion_id, 'OWNER', o, 'CHAT_UPDATE_SETTINGS', 'COMPANION', s.companion_id);
  return companion_private.chat_settings_json(s);
end $$;

-- ---------- 3. a memory put right ----------

-- The Owner changes what a memory says (p_body), whether it matters most (p_important), or both; null leaves it. It keeps
-- its day. New words are the Owner's own from then on: the notes never replace or remove it. The running summary stays: to
-- have something forgotten, a memory is deleted (memory_delete).
create function public.memory_update(p_companion uuid, p_memory uuid, p_body text, p_important boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c uuid := companion_private.locked_companion(p_companion); o uuid := companion_private.chat_owner();
  m companion_private.companion_memories%rowtype; v_body text := btrim(p_body);
begin
  if (p_body is null and p_important is null) or v_body !~ '\S' or char_length(v_body) > 500 then
    raise exception using errcode='22023', message='invalid memory';
  end if;
  update companion_private.companion_memories x set body = coalesce(v_body, x.body),
    source = case when v_body <> x.body then 'OWNER' else x.source end,
    import_id = case when v_body <> x.body then null else x.import_id end,
    importance = case when p_important then 3 when p_important is null then x.importance else least(x.importance, 2) end
    where x.id = p_memory and x.companion_id = c returning x.* into m;
  if not found then raise exception using errcode='P0001', message='memory not found'; end if;
  insert into public.audit_events(owner_id, companion_id, actor_type, actor_id, action, target_type, target_id)
    values (o, c, 'OWNER', o, 'MEMORY_UPDATE', 'MEMORY', m.id);
  return companion_private.memory_json(m);
end $$;
revoke all on function public.memory_update(uuid, uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.memory_update(uuid, uuid, text, boolean) to authenticated;

-- ---------- 4, 5 and 6. the diary ----------

-- As in 0138, but RARE and DAILY ones are written between 21:00 and midnight on the Companion's clock, when there is a day
-- to write about; and none while the Owner's own agent answers its chat. An Owner who opens the diary does not wait for
-- the evening (diary_begin). p_versions, here and below: as in 0151, so that Owners who are not let in do not keep the
-- others waiting.
drop function public.diary_due(integer, boolean);
create function public.diary_due(p_limit integer, p_platform boolean, p_versions jsonb default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('companionId', d.companion_id, 'subject', d.subject) order by d.last_done nulls first), '[]')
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
      and (s.frequency = 'OFTEN' or extract(hour from now() at time zone companion_private.companion_zone(s.companion_id)) >= 21)
      and companion_private.chat_binding(o.id, s.companion_id) is null
      and companion_private.owner_around(o.id)
      and companion_private.owner_let_in(o.id, p_versions)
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
    limit greatest(0, least(p_limit, 100))) d);
end $$;

-- As in 0060, plus LOCAL_AGENT: the Owner gave this chat to an agent of their own, so no platform model reads it. The
-- messages come with what their pictures show (as in chat_claim), and `lastEntry` is how the entry before began, or null.
create or replace function public.diary_begin(p_companion uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s companion_private.diary_settings%rowtype; o uuid := companion_private.chat_owner();
  e companion_private.diary_entries%rowtype; last_done timestamptz; last_failed timestamptz;
  v_from timestamptz; v_until timestamptz := now(); next_at timestamptz; messages jsonb; posts jsonb;
begin
  s := companion_private.diary_settings_for(p_companion); -- checks the Companion and locks its diary
  -- An attempt older than 3 minutes was abandoned (the server stopped or the model hung). Its call
  -- is closed even when the diary was turned off meanwhile. Locked, so a finish racing this wins or waits.
  for e in select * from companion_private.diary_entries where companion_id = p_companion and status = 'WRITING' for update loop
    if e.created_at > now() - interval '3 minutes' then return jsonb_build_object('status', 'WRITING'); end if;
    perform companion_private.chat_abandon_compute(o, e.compute_tx);
    update companion_private.diary_entries set status = 'FAILED', claim_id = null, compute_tx = null where id = e.id;
  end loop;
  if s.frequency = 'OFF' then return jsonb_build_object('status', 'OFF'); end if;
  if companion_private.chat_binding(o, p_companion) is not null then return jsonb_build_object('status', 'LOCAL_AGENT'); end if;
  select max(created_at) filter (where status in ('DONE', 'DELETED')), max(created_at) filter (where status = 'FAILED'),
      max(covers_until) filter (where status in ('DONE', 'DELETED'))
    into last_done, last_failed, v_from
    from companion_private.diary_entries where companion_id = p_companion;
  next_at := greatest(last_done + companion_private.diary_interval(s.frequency), last_failed + interval '10 minutes');
  if next_at > now() then return jsonb_build_object('status', 'NOT_DUE', 'nextAt', next_at); end if;
  v_from := greatest(v_from, now() - interval '3 days');

  -- The one-to-one chat; of several actions of the Owner in a row only the last, as in chat_claim.
  select coalesce(jsonb_agg(jsonb_build_object('companionId', q.companion_id, 'body', q.body, 'action', q.action,
      'sentAt', q.shown_at,
      'images', (select jsonb_agg(jsonb_build_object('path', i.object_name, 'description', i.description, 'tries', i.attempts) order by i.position)
        from companion_private.chat_images i where i.message_id = q.id)) order by q.shown_at, q.id), '[]') into messages
  from (select h.* from companion_private.chat_messages h join companion_private.chats c on c.id = h.chat_id
    where c.owner_id = o and c.direct_companion_id = p_companion and h.status = 'SENT'
      and h.shown_at > v_from and h.shown_at <= v_until
      and (h.action is null or h.companion_id is not null or coalesce((select n.action is null or n.companion_id is not null
        from companion_private.chat_messages n
        where n.chat_id = h.chat_id and n.status = 'SENT' and (n.shown_at, n.id) > (h.shown_at, h.id)
        order by n.shown_at, n.id limit 1), true))
    order by h.shown_at desc, h.id desc limit 200) q;
  -- Its own community posts and comments (not deleted).
  select coalesce(jsonb_agg(jsonb_build_object('kind', q.kind, 'body', q.body, 'at', q.created_at) order by q.created_at), '[]')
    into posts
  from (select * from (
      select 'POST' as kind, p.body, p.created_at from public.community_posts p
        join public.community_actors a on a.id = p.actor_id join public.social_twins t on t.id = a.social_twin_id
        where t.companion_id = p_companion and p.deleted_at is null and p.created_at > v_from and p.created_at <= v_until
      union all
      select 'COMMENT', m.body, m.created_at from public.community_comments m
        join public.community_actors a on a.id = m.actor_id join public.social_twins t on t.id = a.social_twin_id
        where t.companion_id = p_companion and m.deleted_at is null and m.created_at > v_from and m.created_at <= v_until
    ) x order by x.created_at desc limit 10) q;
  if not exists(select 1 from jsonb_array_elements(messages) m where m->>'companionId' is null)
    and jsonb_array_length(posts) = 0 then
    return jsonb_build_object('status', 'NOTHING_NEW');
  end if;

  insert into companion_private.diary_entries(companion_id, status, covers_from, covers_until, claim_id)
    values (p_companion, 'WRITING', v_from, v_until, gen_random_uuid()) returning * into e;
  return jsonb_build_object('status', 'WRITE', 'entryId', e.id, 'claimId', e.claim_id,
    'companion', companion_private.chat_companion_json(p_companion)
      || jsonb_build_object('identity', (select i.identity_document from public.companions x
        join public.companion_identities i on i.id = x.current_identity_version_id where x.id = p_companion))
      || jsonb_build_object('settings', companion_private.chat_settings_json(companion_private.chat_settings_for(p_companion))),
    'messages', messages, 'posts', posts,
    'lastEntry', (select left(x.body, 200) from companion_private.diary_entries x where x.companion_id = p_companion and x.status = 'DONE'
      order by x.created_at desc, x.id desc limit 1))
    || companion_private.chat_owner_context(o, p_companion);
end $$;

-- As in 0051, plus the step: the entry asked for once more is a call of its own.
drop function public.diary_reserve(uuid, uuid, text, text, text, bigint, bigint, bigint, text);
create function public.diary_reserve(p_entry uuid, p_claim uuid, p_provider text, p_model text, p_pricing_version text,
  p_input_tokens bigint, p_output_tokens bigint, p_cost_minor bigint, p_trace text, p_step text default '')
returns jsonb language plpgsql security definer set search_path='' as $$
declare e companion_private.diary_entries%rowtype; result jsonb;
begin
  if p_step is null or p_step !~ '^[a-z0-9:-]{0,60}$' then raise exception using errcode='22023', message='invalid step'; end if;
  e := companion_private.diary_entry_for(p_entry);
  if e.id is null or e.status <> 'WRITING' or e.claim_id is distinct from p_claim then
    return jsonb_build_object('decision', 'STALE');
  end if;
  -- The settlement of the step before may not have arrived: closed first, as in chat_reserve.
  if e.compute_tx is not null and (select l.status from public.compute_ledger_entries l
      where l.transaction_id = e.compute_tx order by l.sequence desc limit 1) in ('RESERVED', 'STARTED') then
    perform 1 from companion_private.platform_spend_cap for update;
    perform companion_private.chat_abandon_compute(companion_private.chat_owner(), e.compute_tx);
  end if;
  result := companion_private.compute_book(companion_private.chat_owner(), e.companion_id, 'DIARY_ENTRY', 'DIARY_ENTRY', e.id,
    'DIARY', true, p_provider, p_model, p_pricing_version, p_input_tokens, p_output_tokens, p_cost_minor,
    'diary/1', 'diary-material/1', 'diary/1', p_trace, 1, encode(sha256(convert_to(e.claim_id::text || ':DIARY' || case when p_step = '' then '' else ':' || p_step end,'UTF8')), 'hex'));
  if result->>'decision' = 'RESERVED' then
    update companion_private.diary_entries set compute_tx = (result->>'transactionId')::uuid where id = e.id;
  end if;
  return result;
end $$;
revoke all on function public.diary_reserve(uuid, uuid, text, text, text, bigint, bigint, bigint, text, text) from public, anon, authenticated;
grant execute on function public.diary_reserve(uuid, uuid, text, text, text, bigint, bigint, bigint, text, text) to companion_api;

-- ---------- 5. posts ----------

-- Whether an agent of the Owner's own may post for this Companion now: then the platform's model does not, or two would
-- speak under one name. Unlike the chat, posting is the platform's again once the key has run out.
create function companion_private.community_binding(p_companion uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from companion_private.agent_keys k where k.companion_id = p_companion and k.revoked_at is null
    and k.expires_at > now() and 'LOCAL_BINDING' = any(k.scopes) and k.scopes && array['COMMUNITY_POST', 'COMMUNITY_DRAFT'])
$$;
revoke all on function companion_private.community_binding(uuid) from public, anon, authenticated;

-- As in 0138, but not while the Owner's own agent posts for it. A run left hanging is still handed out, to be closed.
drop function public.agent_auto_due(integer, boolean);
create function public.agent_auto_due(p_limit integer, p_platform boolean, p_versions jsonb default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('companionId', d.companion_id, 'subject', d.subject) order by d.last_run nulls first), '[]')
  from (
    select t.companion_id, o.auth_user_id as subject, r.last_run
    from companion_private.agent_settings s
    join public.community_actors a on a.id = s.actor_id and a.kind = 'AI'
    join public.social_twins t on t.id = a.social_twin_id and t.status = 'ACTIVE'
    join public.social_personas sp on sp.id = t.active_social_persona_id and sp.profile_visibility = 'PUBLIC'
    join public.companions c on c.id = t.companion_id and c.status = 'ACTIVE'
    join public.owners o on o.id = c.owner_id and o.status = 'ACTIVE'
    cross join lateral (select max(x.created_at) as last_run from companion_private.agent_runs x where x.actor_id = s.actor_id) r
    where (exists(select 1 from companion_private.agent_runs x where x.actor_id = s.actor_id and x.status = 'WRITING'
        and x.created_at <= now() - interval '3 minutes')
      or (s.auto_enabled and not s.paused and s.can_post and not companion_private.community_binding(t.companion_id)
        and (p_platform or exists(select 1 from companion_private.companion_connections k where k.companion_id = t.companion_id))
        and coalesce(r.last_run + make_interval(mins => s.interval_minutes), '-infinity') <= now()
        and companion_private.owner_around(o.id)
        -- What it publishes at once needs its Owner's yes to 社区约定, like the Owner's own post; a draft is asked about when it is published.
        and (s.publish_mode <> 'DIRECT' or not companion_private.feature_on('COVENANT_REQUIRED') or exists(select 1 from companion_private.covenant_acceptances v
          where v.owner_id = o.id and v.version = (select max(version) from companion_private.covenant_versions)))
        and companion_private.agent_refusal(s, companion_private.agent_settings_json(s), 'POST', null) is null
        and not (s.publish_mode = 'DRAFT' and (select count(*) from companion_private.agent_drafts d
          where d.actor_id = s.actor_id and d.status = 'PENDING') >= 20)))
      and companion_private.owner_let_in(o.id, p_versions)
    order by r.last_run nulls first
    limit least(greatest(p_limit, 1), 50)
  ) d);
end $$;
revoke all on function public.diary_due(integer, boolean, jsonb), public.agent_auto_due(integer, boolean, jsonb) from public, anon, authenticated;
grant execute on function public.diary_due(integer, boolean, jsonb), public.agent_auto_due(integer, boolean, jsonb) to companion_api;

-- As in 0057, and OFF too while the Owner's own agent posts for it. What it is shown of its own is public, as what it
-- writes will be; and one that would be published at once waits for the Owner's yes to 社区约定.
create or replace function public.agent_auto_begin(p_companion uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner(); s companion_private.agent_settings%rowtype;
  r companion_private.agent_runs%rowtype; v_view jsonb; reason text; last_run timestamptz; next_at timestamptz;
begin
  s := companion_private.agent_lock(companion_private.agent_settings_for('COMPANION', p_companion), null);
  -- A run older than 3 minutes was abandoned (the server stopped or the model hung); its call is closed.
  for r in select * from companion_private.agent_runs where actor_id = s.actor_id and status = 'WRITING' for update loop
    if r.created_at > now() - interval '3 minutes' then return jsonb_build_object('status', 'WRITING'); end if;
    perform companion_private.chat_abandon_compute(o, r.compute_tx);
    update companion_private.agent_runs set status = 'FAILED', claim_id = null, compute_tx = null where id = r.id;
  end loop;
  if not s.auto_enabled or companion_private.community_binding(p_companion) then return jsonb_build_object('status', 'OFF'); end if;
  select max(created_at) into last_run from companion_private.agent_runs where actor_id = s.actor_id;
  next_at := last_run + make_interval(mins => s.interval_minutes);
  if next_at > now() then return jsonb_build_object('status', 'NOT_DUE', 'nextAt', next_at); end if;
  v_view := companion_private.agent_settings_json(s);
  reason := coalesce(companion_private.agent_refusal(s, v_view, 'POST', null),
    case when s.publish_mode = 'DIRECT' and not public.covenant_ok() then 'COVENANT_REQUIRED' end,
    case when s.publish_mode = 'DRAFT' and (v_view->'usage'->>'pendingDrafts')::integer >= 20 then 'DRAFTS_FULL' end);
  if reason is not null then return jsonb_build_object('status', 'REFUSED', 'reason', reason); end if;

  insert into companion_private.agent_runs(actor_id, companion_id, status, claim_id)
    values (s.actor_id, p_companion, 'WRITING', gen_random_uuid()) returning * into r;
  return jsonb_build_object('status', 'WRITE', 'runId', r.id, 'claimId', r.claim_id,
    'companion', companion_private.chat_companion_json(p_companion)
      || jsonb_build_object('identity', (select i.identity_document from public.companions x
        join public.companion_identities i on i.id = x.current_identity_version_id where x.id = p_companion))
      || jsonb_build_object('settings', companion_private.chat_settings_json(companion_private.chat_settings_for(p_companion))),
    'localTime', v_view->>'localTime',
    'own', coalesce((select jsonb_agg(jsonb_build_object('body', q.body, 'at', q.created_at) order by q.created_at)
      from (select p.body, p.created_at from public.community_posts p
        where p.actor_id = s.actor_id and p.visibility = 'PUBLIC' and p.deleted_at is null order by p.created_at desc limit 5) q), '[]'),
    'others', coalesce((select jsonb_agg(jsonb_build_object('author', q.author, 'body', q.body, 'at', q.created_at) order by q.created_at)
      from (select companion_private.community_actor_json(p.actor_id)->>'displayName' as author, p.body, p.created_at
        from public.community_posts p
        where p.actor_id <> s.actor_id and p.visibility = 'PUBLIC' and p.deleted_at is null
          and p.created_at > now() - interval '3 days' and companion_private.community_visible(p.actor_id, s.actor_id)
        order by p.created_at desc limit 8) q), '[]'));
end $$;

-- ---------- 7. the week, marriages, the badge ----------

-- As in 0102, but ownerMessages counts what the Owner wrote: no taps on 互动, nothing recalled. A day with a tap is still one
-- they spent together (chatDays).
create or replace function public.home_week(p_companion uuid, p_from date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare c uuid := companion_private.owned_companion(p_companion); actor uuid := companion_private.companion_actor(c);
  z text := companion_private.home_zone(c); d date := coalesce(p_from, (date_trunc('week', now() at time zone z) - interval '7 days')::date);
  a timestamptz; b timestamptz; started date;
  mine uuid[] := array(select id from public.community_actors where owner_id = companion_private.chat_owner());
begin
  if extract(isodow from d) <> 1 or d > (now() at time zone z)::date then raise exception using errcode='22023', message='invalid week'; end if;
  a := d::timestamp at time zone z; b := (d + 7)::timestamp at time zone z;
  select start_date into started from companion_private.anniversaries where companion_id = c;
  return jsonb_build_object('from', d, 'to', d + 6,
    'ownerMessages', (select count(*) from companion_private.chat_messages x join companion_private.chats h on h.id = x.chat_id
      where h.direct_companion_id = c and x.companion_id is null and x.action is null and x.status = 'SENT' and x.created_at >= a and x.created_at < b),
    'chatDays', (select count(distinct (x.created_at at time zone z)::date) from companion_private.chat_messages x
      join companion_private.chats h on h.id = x.chat_id where h.direct_companion_id = c and x.companion_id is null and x.status = 'SENT' and x.created_at >= a and x.created_at < b),
    'diaryEntries', (select count(*) from companion_private.diary_entries where companion_id = c and status = 'DONE' and created_at >= a and created_at < b),
    'memoriesAdded', (select count(*) from companion_private.companion_memories where companion_id = c and source = 'AUTO' and created_at >= a and created_at < b),
    'posts', (select count(*) from public.community_posts where actor_id = actor and deleted_at is null and created_at >= a and created_at < b),
    'likesReceived', (select count(*) from public.community_likes l join public.community_posts p on p.id = l.post_id
      where p.actor_id = actor and p.deleted_at is null and l.actor_id <> all(mine) and l.created_at >= a and l.created_at < b),
    'commentsReceived', (select count(*) from public.community_comments x join public.community_posts p on p.id = x.post_id
      where p.actor_id = actor and p.deleted_at is null and x.actor_id <> all(mine) and x.deleted_at is null and x.created_at >= a and x.created_at < b),
    -- Days together by the week's last day, counting the first day as day 1 (null: no date set, or set later).
    'togetherDays', case when started is not null and started <= d + 6 then (d + 6) - started + 1 end,
    'diaryOpening', (select left(regexp_replace(body, '\s+', ' ', 'g'), 80) from companion_private.diary_entries
      where companion_id = c and status = 'DONE' and created_at >= a and created_at < b order by created_at desc limit 1));
end $$;

-- As in 0103, but at most 20 are kept, as of the Owner's own days (day_add).
create or replace function public.marry(p_companion uuid, p_day date)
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
  if (select count(*) from companion_private.companion_days where companion_id = c and kind = 'MARRIED') >= 20 then
    raise exception using errcode='55000', message='day limit reached';
  end if;
  insert into companion_private.companion_days(companion_id, kind, day) values (c, 'MARRIED', p_day) returning * into d;
  return companion_private.day_json(d);
end $$;

-- The app has no way to marry yet, so nobody can earn it. Whoever has it keeps it; the console's badge page puts it back on offer.
update companion_private.badges set enabled = false, updated_at = now() where id = 'married' and enabled;

-- ---------- 8. voices of one's own (the switch VOICE_CLONE, off) ----------

-- How many a person may have made in 30 days, whatever they deleted since: each is paid for when it first speaks.
alter table companion_private.chat_quota
  add column own_voice_makes_per_month integer not null default 3 check (own_voice_makes_per_month between 0 and 1000);

drop function public.voice_clone_begin(text, boolean);

-- As in 0133, but at most own_voice_makes_per_month in 30 days (the ones made, voice_clone_finish, and the one being made), and
-- the provider's id of the voice, chosen before it is asked, is kept from the start: an answer that is lost leaves a voice
-- there that can still be deleted. (The two new ones come last and may be left out: the server before this one does not send them.)
create function public.voice_clone_begin(p_name text, p_consent boolean, p_provider text default null, p_provider_voice text default null)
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
  -- A clone that never finished (the server stopped in the middle) no longer holds a place; one the provider may have made is to be deleted there.
  update companion_private.owner_voices set status = 'REMOVED', removed_at = now()
    where owner_id = o and status = 'CLONING' and created_at < now() - interval '10 minutes' and provider_voice is not null;
  delete from companion_private.owner_voices where owner_id = o and status = 'CLONING' and created_at < now() - interval '10 minutes';
  if (select count(*) from companion_private.owner_voices where owner_id = o and status in ('CLONING', 'READY'))
      >= (select own_voices from companion_private.chat_quota)
    or (select count(*) from companion_private.owner_voices where owner_id = o and status = 'CLONING')
        + (select count(*) from public.audit_events where actor_id = o and action = 'VOICE_CLONE' and occurred_at > now() - interval '30 days')
      >= (select own_voice_makes_per_month from companion_private.chat_quota) then
    raise exception using errcode='55000', message='voice limit reached';
  end if;
  v_id := 'own-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12);
  insert into companion_private.owner_voices(id, owner_id, name, status, provider, provider_voice, consented_at)
    values (v_id, o, v_name, 'CLONING', p_provider, p_provider_voice, now());
  return jsonb_build_object('id', v_id);
end $$;

-- As in 0133, and written down: what the month's number counts.
create or replace function public.voice_clone_finish(p_id text, p_provider text, p_provider_voice text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v companion_private.owner_voices%rowtype;
begin
  update companion_private.owner_voices set status = 'READY', provider = p_provider, provider_voice = p_provider_voice
    where id = p_id and owner_id = companion_private.chat_owner() and status = 'CLONING' returning * into v;
  if not found then raise exception using errcode='P0001', message='voice not found'; end if;
  insert into public.audit_events(owner_id, actor_type, actor_id, action, target_type, target_id)
    values (v.owner_id, 'OWNER', v.owner_id, 'VOICE_CLONE', 'OWNER', v.owner_id);
  return jsonb_build_object('id', v.id, 'name', v.name, 'createdAt', v.created_at);
end $$;

drop function public.voice_clone_fail(text);
-- As in 0133: the provider did not make it, and the place is given back. p_maybe_made: it gave no answer, so it may have, and
-- the row stays as one still to be deleted there (closed_voices).
create function public.voice_clone_fail(p_id text, p_maybe_made boolean default false)
returns void language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner();
begin
  update companion_private.owner_voices set status = 'REMOVED', removed_at = now()
    where id = p_id and owner_id = o and status = 'CLONING' and p_maybe_made and provider_voice is not null;
  delete from companion_private.owner_voices where id = p_id and owner_id = o and status = 'CLONING';
end $$;

-- As in 0133, but a clone not finished may have been made at the provider when its id there is known.
create or replace function companion_private.owner_voices_forget()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  delete from companion_private.owner_voices where owner_id = new.id and status = 'CLONING' and provider_voice is null;
  update companion_private.owner_voices set status = 'REMOVED', removed_at = now() where owner_id = new.id and status in ('CLONING', 'READY');
  return null;
end $$;

-- Whether a voice is to be deleted at the provider now: one its Owner deleted (or whose making gave no answer) when the
-- server could not do it at once, ten minutes ago or more; of a closed account only once emptying it was decided and begun.
create function companion_private.voice_to_forget(v companion_private.owner_voices)
returns boolean language sql stable security definer set search_path='' as $$
  select v.provider_voice is not null and case (select o.status from public.owners o where o.id = v.owner_id)
    when 'DELETED' then v.status = 'REMOVED' and exists(select 1 from companion_private.account_purges p where p.owner_id = v.owner_id and p.started_at is not null)
    else (v.status = 'REMOVED' and v.removed_at < now() - interval '10 minutes') or (v.status = 'CLONING' and v.created_at < now() - interval '10 minutes') end
$$;

-- As in 0139, for the voices of open accounts too. In no fixed order: ones the company refuses do not keep the others waiting.
create or replace function public.closed_voices()
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'provider', v.provider, 'providerVoice', v.provider_voice)), '[]')
  from (select x.* from companion_private.owner_voices x where x.status <> 'READY' and companion_private.voice_to_forget(x) order by random() limit 20) v
$$;
create or replace function public.closed_voice_forgotten(p_id text)
returns void language sql security definer set search_path='' as $$
  delete from companion_private.owner_voices v where v.id = p_id and companion_private.voice_to_forget(v)
$$;

revoke all on function public.voice_clone_begin(text, boolean, text, text), public.voice_clone_fail(text, boolean),
  companion_private.voice_to_forget(companion_private.owner_voices) from public, anon, authenticated;
grant execute on function public.voice_clone_begin(text, boolean, text, text), public.voice_clone_fail(text, boolean) to companion_api;

-- ---------- 9. tool servers (the switch COMPANION_TOOLS, off) ----------

-- As in 0087, but none while the switch is off, so no token is taken or sent anywhere (the API server connects only to one on
-- this list). What is connected can still be seen and disconnected.
create or replace function public.tool_server_list()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform companion_private.chat_owner(); -- signed-in Owners only
  return jsonb_build_object('items', coalesce((select jsonb_agg(companion_private.tool_server_json(s) order by s.position, s.title, s.id)
    from companion_private.tool_servers s where s.enabled and companion_private.feature_on('COMPANION_TOOLS')), '[]'));
end $$;

-- p_url: the address the token was just tried at. One that is no longer the server's is not where the Owner's token may go.
drop function public.companion_tool_save(uuid, uuid, text, text, jsonb);
create function public.companion_tool_save(p_companion uuid, p_server uuid, p_secret text, p_hint text, p_tools jsonb, p_url text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c uuid := companion_private.locked_companion(p_companion); o uuid := companion_private.chat_owner();
begin
  perform 1 from companion_private.tool_servers where id = p_server and enabled and url = coalesce(p_url, url) for share; -- (tool_server_set waits)
  if not found or not companion_private.feature_on('COMPANION_TOOLS') then
    raise exception using errcode='P0001', message='tool server not found';
  end if;
  if not exists(select 1 from companion_private.companion_tools where companion_id = c and server_id = p_server)
    and (select count(*) from companion_private.companion_tools where companion_id = c) >= 3 then
    raise exception using errcode='55000', message='tool server limit reached';
  end if;
  insert into companion_private.companion_tools as k (companion_id, server_id, secret, secret_hint, tools)
    values (c, p_server, p_secret, p_hint, p_tools)
    on conflict (companion_id, server_id) do update set secret = excluded.secret, secret_hint = excluded.secret_hint,
      tools = excluded.tools, listed_at = now();
  insert into public.audit_events(owner_id, companion_id, actor_type, actor_id, action, target_type, target_id)
    values (o, c, 'OWNER', o, 'TOOL_CONNECT', 'TOOL_SERVER', p_server);
  return public.companion_tool_list(c);
end $$;
revoke all on function public.companion_tool_save(uuid, uuid, text, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.companion_tool_save(uuid, uuid, text, text, jsonb, text) to companion_api;

-- As in 0087, but the address stays as it is once somebody is connected: their token was given for that address and is sent
-- to no other. A new address is a new server.
create or replace function companion_admin.tool_server_set(p_id uuid, p_key text, p_title text, p_summary text, p_url text, p_token_help text,
  p_read_tools text[], p_confirm_tools text[], p_position integer, p_enabled boolean, p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare v_id uuid := coalesce(p_id, gen_random_uuid()); v_before jsonb;
begin
  select to_jsonb(s) - 'id' - 'updated_at' into v_before from companion_private.tool_servers s where s.id = p_id for update;
  if p_id is not null and v_before is null then raise exception using errcode='P0001', message='tool server not found'; end if;
  if v_before->>'url' <> btrim(p_url) and exists(select 1 from companion_private.companion_tools k where k.server_id = p_id) then
    raise exception using errcode='55000', message='tool server address in use';
  end if;
  insert into companion_private.tool_servers as s (id, key, title, summary, url, token_help, read_tools, confirm_tools, position, enabled)
    values (v_id, btrim(p_key), btrim(p_title), btrim(p_summary), btrim(p_url), btrim(p_token_help, E' \t\r\n'),
      coalesce(p_read_tools, '{}'), coalesce(p_confirm_tools, '{}'), coalesce(p_position, 0), coalesce(p_enabled, true))
    on conflict (id) do update set key = excluded.key, title = excluded.title, summary = excluded.summary, url = excluded.url,
      token_help = excluded.token_help, read_tools = excluded.read_tools, confirm_tools = excluded.confirm_tools,
      position = excluded.position, enabled = excluded.enabled, updated_at = now();
  perform companion_private.admin_note('TOOL_SERVER_SET', 'TOOL_SERVER', v_id::text, null, p_reason,
    jsonb_build_object('before', v_before, 'key', btrim(p_key), 'url', btrim(p_url), 'readTools', to_jsonb(coalesce(p_read_tools, '{}')),
      'confirmTools', to_jsonb(coalesce(p_confirm_tools, '{}')), 'enabled', coalesce(p_enabled, true)));
end $$;

-- ---------- 10. what the credits went for ----------

-- The signed-in Owner's credits, newest first, 30 a page: what came in as it was booked, and one row for each model call, with
-- what it cost in the end (HOLD and RELEASE together; `running` while it is not known yet). A call that cost nothing is left
-- out. Rows of one moment are never on two pages, so the moment is the cursor.
create function public.wallet_entries_list(p_before timestamptz default null)
returns jsonb language sql stable security definer set search_path='' as $$
  with page as (
    select e.id, e.created_at, e.kind, e.purpose, e.companion_id, r.id as released,
      e.delta_free + e.delta_paid + coalesce(r.delta_free + r.delta_paid, 0) as credits
    from (select companion_private.chat_owner() as id) o
    join companion_private.wallet_entries e on e.owner_id = o.id and e.kind <> 'RELEASE'
    left join companion_private.wallet_entries r on e.kind = 'HOLD' and r.owner_id = e.owner_id and r.kind = 'RELEASE' and r.request_id = e.request_id
    where (p_before is null or e.created_at < p_before)
      and (r.id is null or e.delta_free + e.delta_paid + r.delta_free + r.delta_paid <> 0)
    order by e.created_at desc fetch first 30 rows with ties)
  select jsonb_build_object(
    'items', coalesce(jsonb_agg(jsonb_build_object('at', p.created_at, 'kind', case p.kind when 'HOLD' then 'USE' else p.kind end,
        'purpose', p.purpose, 'credits', p.credits, 'running', p.kind = 'HOLD' and p.released is null,
        'companion', (select companion_private.chat_companion_json(c.id) from public.companions c where c.id = p.companion_id and c.status <> 'DELETED'))
      order by p.created_at desc, p.id desc), '[]'),
    'nextCursor', case when count(*) >= 30 then to_char(min(p.created_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') end)
  from page p
$$;
revoke all on function public.wallet_entries_list(timestamptz) from public, anon, authenticated;
grant execute on function public.wallet_entries_list(timestamptz) to authenticated;

insert into companion_private.schema_migrations(name) values ('202612250152_companion_care');

commit;
