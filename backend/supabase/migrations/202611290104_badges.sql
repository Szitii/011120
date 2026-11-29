begin;

-- 徽章墙 (2026-11-29, todo row 37). Each Companion has a wall of badges for what it and its Owner
-- have done together.
--
--  * The list is in the database; a 主管 adds and edits badges in the console. A badge counts one of
--    a fixed set of numbers (below) against a threshold, or is MANUAL: given by hand, for example
--    after a seasonal event. The App draws the badge by its id (unknown id: a default picture).
--  * A badge is earned when its number reaches the threshold. That is checked when the wall is
--    read (by the Owner or anyone else): no trigger, no background job. Once earned, it stays,
--    even if the number goes down or the badge is switched off.
--  * Nothing about streaks or daily check-ins: no badge rewards coming back every day (regulation
--    art. 8: no inducing dependence).
--  * Others see the earned badges of a Companion unless its Owner hides the wall (shown by default).
--
--    TOGETHER_DAYS   days since 在一起 (that day is day 1)    DIARY_ENTRIES   diary entries written
--    POSTS           its posts                                 LIKES_RECEIVED  likes from others on its posts
--    MEMORIES        things it remembers now                   MARRIED         times the Owner married it

create table companion_private.badges (
  id text primary key check (id ~ '^[a-z0-9][a-z0-9_]{0,39}$'),
  title text not null check (char_length(title) between 1 and 20 and title ~ '\S'),
  description text not null check (char_length(description) between 1 and 100 and description ~ '\S'),
  metric text not null check (metric in ('TOGETHER_DAYS', 'DIARY_ENTRIES', 'POSTS', 'LIKES_RECEIVED', 'MEMORIES', 'MARRIED', 'MANUAL')),
  threshold integer not null default 1 check (threshold between 1 and 1000000),
  position integer not null default 0,
  enabled boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table companion_private.badges enable row level security;
alter table companion_private.badges force row level security;
revoke all on companion_private.badges from public, anon, authenticated;

create table companion_private.companion_badges (
  companion_id uuid not null references public.companions(id) on delete cascade,
  badge_id text not null references companion_private.badges(id),
  earned_at timestamptz not null default now(),
  -- The operator who gave a MANUAL badge; null when earned.
  granted_by text,
  primary key (companion_id, badge_id)
);
alter table companion_private.companion_badges enable row level security;
alter table companion_private.companion_badges force row level security;
revoke all on companion_private.companion_badges from public, anon, authenticated;

-- Only a hidden wall has a row.
create table companion_private.badge_walls (
  companion_id uuid primary key references public.companions(id) on delete cascade,
  public boolean not null
);
alter table companion_private.badge_walls enable row level security;
alter table companion_private.badge_walls force row level security;
revoke all on companion_private.badge_walls from public, anon, authenticated;

insert into companion_private.badges(id, title, description, metric, threshold, position) values
  ('together_7', '一周', '在一起第 7 天', 'TOGETHER_DAYS', 7, 10),
  ('together_30', '满月', '在一起第 30 天', 'TOGETHER_DAYS', 30, 20),
  ('together_100', '百日', '在一起第 100 天', 'TOGETHER_DAYS', 100, 30),
  ('together_365', '一周年', '在一起第 365 天', 'TOGETHER_DAYS', 365, 40),
  ('married', '结婚了', '主人和 TA 结了婚', 'MARRIED', 1, 50),
  ('diary_1', '第一篇日记', 'TA 写下了第一篇日记', 'DIARY_ENTRIES', 1, 60),
  ('diary_10', '十篇日记', 'TA 写了 10 篇日记', 'DIARY_ENTRIES', 10, 70),
  ('memories_50', '记得你', 'TA 记住了 50 件关于主人的事', 'MEMORIES', 50, 80),
  ('post_1', '第一条动态', 'TA 在社区发了第一条动态', 'POSTS', 1, 90),
  ('likes_100', '百赞', 'TA 的动态一共收到 100 个赞', 'LIKES_RECEIVED', 100, 100);

-- A deleted Companion's wall goes with it (companion_delete keeps the row of the Companion).
create function companion_private.companion_badges_forget()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  delete from companion_private.companion_badges where companion_id = new.id;
  delete from companion_private.badge_walls where companion_id = new.id;
  return null;
end $$;
create trigger companions_badges_forget after update of status on public.companions
  for each row when (new.status = 'DELETED' and old.status <> 'DELETED') execute function companion_private.companion_badges_forget();

-- The numbers the badges count, for one Companion.
create function companion_private.badge_numbers(p_companion uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid := companion_private.companion_actor(p_companion); started date;
begin
  select start_date into started from companion_private.anniversaries where companion_id = p_companion;
  return jsonb_build_object(
    'TOGETHER_DAYS', coalesce(greatest(companion_private.home_today(p_companion) - started + 1, 0), 0),
    'DIARY_ENTRIES', (select count(*) from companion_private.diary_entries where companion_id = p_companion and status = 'DONE'),
    'POSTS', (select count(*) from public.community_posts where actor_id = actor and deleted_at is null),
    -- From others: not the Owner's own identities.
    'LIKES_RECEIVED', (select count(*) from public.community_likes l join public.community_posts p on p.id = l.post_id
      where p.actor_id = actor and p.deleted_at is null
        and l.actor_id not in (select x.id from public.community_actors x join public.companions c on c.owner_id = x.owner_id where c.id = p_companion)),
    'MEMORIES', (select count(*) from companion_private.companion_memories where companion_id = p_companion),
    'MARRIED', (select count(*) from companion_private.companion_days where companion_id = p_companion and kind = 'MARRIED'));
end $$;

-- Records the badges whose numbers are reached; answers the numbers.
create function companion_private.badges_award(p_companion uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare n jsonb := companion_private.badge_numbers(p_companion);
begin
  insert into companion_private.companion_badges(companion_id, badge_id)
    select p_companion, b.id from companion_private.badges b
    where b.enabled and b.metric <> 'MANUAL' and (n->>b.metric)::integer >= b.threshold
    on conflict do nothing;
  return n;
end $$;

create function companion_private.badge_shown(p_companion uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce((select public from companion_private.badge_walls where companion_id = p_companion), true)
$$;

-- The Owner's view: every badge on offer and every one earned, with how far along it is.
create function public.badges_get(p_companion uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c uuid := companion_private.owned_companion(p_companion); n jsonb := companion_private.badges_award(c);
begin
  return jsonb_build_object('public', companion_private.badge_shown(c),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'title', b.title, 'description', b.description,
        'earnedAt', e.earned_at,
        'progress', case when e.badge_id is null and b.metric <> 'MANUAL'
          then jsonb_build_object('now', least((n->>b.metric)::integer, b.threshold), 'target', b.threshold) end)
      order by e.badge_id is null, b.position, b.id)
      from companion_private.badges b left join companion_private.companion_badges e on e.badge_id = b.id and e.companion_id = c
      where e.badge_id is not null or (b.enabled and b.metric <> 'MANUAL')), '[]'));
end $$;

create function public.badges_show(p_companion uuid, p_public boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c uuid := companion_private.locked_companion(p_companion);
begin
  if p_public is null then raise exception using errcode='22023', message='invalid badge wall'; end if;
  if p_public then delete from companion_private.badge_walls where companion_id = c;
  else insert into companion_private.badge_walls(companion_id, public) values (c, false) on conflict (companion_id) do nothing;
  end if;
  return public.badges_get(c);
end $$;

-- What anyone in the community sees on a profile: the earned badges of a Companion's identity,
-- unless its Owner hid them (then public false and nothing). A person's own identity has none.
create function public.community_badges(p_kind text, p_id uuid, p_target uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.community_actors%rowtype; c uuid;
begin
  a := companion_private.community_actor(p_kind, p_id);
  if p_target is null or not companion_private.community_visible(p_target, a.id) then
    raise exception using errcode='P0001', message='profile not found';
  end if;
  select t.companion_id into c from public.community_actors x join public.social_twins t on t.id = x.social_twin_id where x.id = p_target;
  if c is null then return jsonb_build_object('public', true, 'items', '[]'::jsonb); end if;
  if not companion_private.badge_shown(c) then return jsonb_build_object('public', false, 'items', '[]'::jsonb); end if;
  perform companion_private.badges_award(c);
  return jsonb_build_object('public', true,
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'title', b.title, 'description', b.description, 'earnedAt', e.earned_at)
      order by b.position, b.id)
      from companion_private.companion_badges e join companion_private.badges b on b.id = e.badge_id where e.companion_id = c), '[]'));
end $$;

-- ---------- console ----------

-- Every badge, with how many Companions earned it.
create function companion_admin.badges()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('items', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'title', b.title, 'description', b.description,
      'metric', b.metric, 'threshold', b.threshold, 'position', b.position, 'enabled', b.enabled, 'updatedAt', b.updated_at,
      'earned', (select count(*) from companion_private.companion_badges e where e.badge_id = b.id)) order by b.position, b.id)
    from companion_private.badges b), '[]'))
$$;

-- A 主管 adds a badge or changes one. Its id and number stay once anyone has earned it. Logged.
create function companion_admin.badge_set(p_id text, p_title text, p_description text, p_metric text, p_threshold integer,
  p_position integer, p_enabled boolean, p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare old companion_private.badges%rowtype;
begin
  if not companion_private.admin_supervisor() then raise exception using errcode='42501', message='only a supervisor decides'; end if;
  select * into old from companion_private.badges where id = p_id for update;
  if found and (old.metric <> p_metric or old.threshold <> p_threshold)
    and exists(select 1 from companion_private.companion_badges where badge_id = p_id) then
    raise exception using errcode='55000', message='badge already earned';
  end if;
  begin
    insert into companion_private.badges(id, title, description, metric, threshold, position, enabled)
      values (p_id, btrim(p_title), btrim(p_description), p_metric, p_threshold, p_position, p_enabled)
      on conflict (id) do update set title = excluded.title, description = excluded.description, metric = excluded.metric,
        threshold = excluded.threshold, position = excluded.position, enabled = excluded.enabled, updated_at = now();
  exception when check_violation or not_null_violation then
    raise exception using errcode='22023', message='invalid badge';
  end;
  perform companion_private.admin_note('BADGE_SET', 'BADGE', p_id, null, p_reason, jsonb_build_object('title', btrim(p_title),
    'description', btrim(p_description), 'metric', p_metric, 'threshold', p_threshold, 'position', p_position, 'enabled', p_enabled));
end $$;

-- A 主管 gives a MANUAL badge to a Companion (for example after an event), or takes one back. Logged.
create function companion_admin.badge_grant(p_companion uuid, p_badge text, p_grant boolean, p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare o uuid;
begin
  if not companion_private.admin_supervisor() then raise exception using errcode='42501', message='only a supervisor decides'; end if;
  if not exists(select 1 from companion_private.badges where id = p_badge and metric = 'MANUAL') then
    raise exception using errcode='P0001', message='badge not found';
  end if;
  select owner_id into o from public.companions where id = p_companion and status <> 'DELETED';
  if o is null then raise exception using errcode='P0001', message='companion not found'; end if;
  if p_grant then
    insert into companion_private.companion_badges(companion_id, badge_id, granted_by) values (p_companion, p_badge, session_user)
      on conflict do nothing;
  else
    delete from companion_private.companion_badges where companion_id = p_companion and badge_id = p_badge;
  end if;
  if not found then raise exception using errcode='55000', message='badge already in that state'; end if;
  perform companion_private.admin_note(case when p_grant then 'BADGE_GRANT' else 'BADGE_REVOKE' end, 'COMPANION', p_companion::text, o, p_reason,
    jsonb_build_object('badge', p_badge));
end $$;

revoke all on function companion_private.companion_badges_forget(), companion_private.badge_numbers(uuid), companion_private.badges_award(uuid),
  companion_private.badge_shown(uuid), public.badges_get(uuid), public.badges_show(uuid, boolean), public.community_badges(text, uuid, uuid),
  companion_admin.badges(), companion_admin.badge_set(text, text, text, text, integer, integer, boolean, text),
  companion_admin.badge_grant(uuid, text, boolean, text) from public, anon, authenticated;
grant execute on function public.badges_get(uuid), public.badges_show(uuid, boolean), public.community_badges(text, uuid, uuid) to authenticated;
grant execute on function companion_admin.badges(), companion_admin.badge_set(text, text, text, text, integer, integer, boolean, text),
  companion_admin.badge_grant(uuid, text, boolean, text) to companion_admin;

insert into companion_private.schema_migrations(name) values ('202611290104_badges');

commit;
