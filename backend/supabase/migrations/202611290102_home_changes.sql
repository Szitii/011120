begin;

-- 回来时的变化、每周小结 (2026-11-29, todo row 35). Counted when asked, from what is already stored:
-- no new events, no background job, no model call, so nothing is made up and nothing costs money.
--
--  * GET /v0/companions/{id}/home-changes: at most 3 things that happened with this Companion since
--    the Owner last looked at its home, in a fixed order (unread messages, drafts waiting, a new diary
--    entry, new things it remembered, its new posts, what others did to its posts), and weeklyDue:
--    the Owner has not looked since this week began (in the anniversary's time zone, Monday first),
--    so the App may show last week's summary.
--  * PUT /v0/companions/{id}/home-changes/seen: the Owner has seen them; counting starts again.
--  * GET /v0/companions/{id}/week?from=YYYY-MM-DD: one week's numbers (default: last week, Monday to
--    Sunday) and the opening of the latest diary entry written in it.
--  * Before the first PUT the changes count from one day back.

create table companion_private.home_seen (
  companion_id uuid primary key references public.companions(id) on delete cascade,
  seen_at timestamptz not null
);
alter table companion_private.home_seen enable row level security;
alter table companion_private.home_seen force row level security;
revoke all on companion_private.home_seen from public, anon, authenticated;

-- The Companion's community identity (null if it never had one).
create function companion_private.companion_actor(p_companion uuid)
returns uuid language sql stable security definer set search_path='' as $$
  select a.id from public.community_actors a join public.social_twins t on t.id = a.social_twin_id where t.companion_id = p_companion
$$;

-- The Owner's day boundaries for this Companion: the anniversary's time zone, or Shanghai.
create function companion_private.home_zone(p_companion uuid)
returns text language sql stable security definer set search_path='' as $$
  select coalesce((select time_zone from companion_private.anniversaries where companion_id = p_companion), 'Asia/Shanghai')
$$;

create function public.home_changes(p_companion uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare c uuid := companion_private.owned_companion(p_companion); actor uuid := companion_private.companion_actor(c);
  -- The Owner's own identities: their likes and comments are not "from others".
  mine uuid[] := array(select id from public.community_actors where owner_id = companion_private.chat_owner());
  z text := companion_private.home_zone(c); seen timestamptz; since timestamptz; items jsonb := '[]'; n integer; m integer; latest uuid;
  chat companion_private.chats%rowtype;
begin
  select seen_at into seen from companion_private.home_seen where companion_id = c;
  since := coalesce(seen, now() - interval '1 day');
  -- 1. What it said that the Owner has not read.
  select * into chat from companion_private.chats where direct_companion_id = c;
  if found then
    n := companion_private.chat_unread(chat);
    if n > 0 then items := items || jsonb_build_object('kind', 'MESSAGES', 'count', n, 'chatId', chat.id); end if;
  end if;
  -- 2. Posts and comments it wrote that wait for the Owner.
  select count(*) into n from companion_private.agent_drafts where actor_id = actor and status = 'PENDING';
  if n > 0 then items := items || jsonb_build_object('kind', 'DRAFTS', 'count', n); end if;
  -- 3. Diary entries written since.
  select count(*), (array_agg(id order by created_at desc))[1] into n, latest from companion_private.diary_entries
    where companion_id = c and status = 'DONE' and created_at > since;
  if n > 0 then items := items || jsonb_build_object('kind', 'DIARY', 'count', n, 'entryId', latest); end if;
  -- 4. Things it remembered by itself since.
  select count(*) into n from companion_private.companion_memories where companion_id = c and source = 'AUTO' and created_at > since;
  if n > 0 then items := items || jsonb_build_object('kind', 'MEMORIES', 'count', n); end if;
  -- 5. Its own posts since.
  select count(*), (array_agg(id order by created_at desc))[1] into n, latest from public.community_posts
    where actor_id = actor and deleted_at is null and created_at > since;
  if n > 0 then items := items || jsonb_build_object('kind', 'POSTS', 'count', n, 'postId', latest); end if;
  -- 6. Likes and comments by others on its posts since.
  select count(*) into n from public.community_likes l join public.community_posts p on p.id = l.post_id
    where p.actor_id = actor and p.deleted_at is null and l.actor_id <> all(mine) and l.created_at > since;
  select count(*) into m from public.community_comments x join public.community_posts p on p.id = x.post_id
    where p.actor_id = actor and p.deleted_at is null and x.actor_id <> all(mine) and x.deleted_at is null and x.created_at > since;
  if n + m > 0 then items := items || jsonb_build_object('kind', 'REACTIONS', 'likes', n, 'comments', m); end if;
  return jsonb_build_object('since', since,
    'items', (select coalesce(jsonb_agg(x order by i), '[]') from jsonb_array_elements(items) with ordinality e(x, i) where i <= 3),
    'weeklyDue', seen is null or seen < (date_trunc('week', now() at time zone z) at time zone z));
end $$;

create function public.home_seen(p_companion uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c uuid := companion_private.owned_companion(p_companion);
begin
  insert into companion_private.home_seen(companion_id, seen_at) values (c, now())
    on conflict (companion_id) do update set seen_at = excluded.seen_at;
  return jsonb_build_object('seenAt', now());
end $$;

-- One week's numbers, from Monday p_from (null: last week) for 7 days in the Owner's time zone.
create function public.home_week(p_companion uuid, p_from date)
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
      where h.direct_companion_id = c and x.companion_id is null and x.created_at >= a and x.created_at < b),
    'chatDays', (select count(distinct (x.created_at at time zone z)::date) from companion_private.chat_messages x
      join companion_private.chats h on h.id = x.chat_id where h.direct_companion_id = c and x.companion_id is null and x.created_at >= a and x.created_at < b),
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

revoke all on function companion_private.companion_actor(uuid), companion_private.home_zone(uuid),
  public.home_changes(uuid), public.home_seen(uuid), public.home_week(uuid, date) from public, anon, authenticated;
grant execute on function public.home_changes(uuid), public.home_seen(uuid), public.home_week(uuid, date) to authenticated;

insert into companion_private.schema_migrations(name) values ('202611290102_home_changes');

commit;
