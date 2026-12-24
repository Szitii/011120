begin;

-- Two functions as they were, with one thing each held back.
--
-- 1. The console's page of an Owner (owner_detail, 0122) says that there is a post only its author can
--    see, and not what is in it; nor the comments under it. Everything else others can read, and so can
--    the team. The console prints `body` as it is.
-- 2. weeklyDue (home_changes, 0102) is for a Companion that was there last week: the summary of a week
--    before it was made has nothing in it.

create or replace function companion_admin.owner_detail(p_owner uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'owner', jsonb_build_object('id', o.id, 'email', u.email, 'displayName', o.display_name, 'status', o.status,
      'createdAt', o.created_at) || companion_private.owner_birth_date_json(o.id),
    'companions', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'status', c.status, 'displayName', i.display_name,
        'twinId', t.id, 'twinStatus', t.status, 'actorId', a.id) order by c.created_at, c.id)
      from public.companions c left join public.companion_identities i on i.id = c.current_identity_version_id
        left join public.social_twins t on t.companion_id = c.id
        left join public.community_actors a on a.social_twin_id = t.id
      where c.owner_id = o.id), '[]'),
    'posts', coalesce((select jsonb_agg(x.item order by x.created_at desc, x.id desc) from (
      select p.created_at, p.id, jsonb_build_object('id', p.id, 'author', companion_private.community_actor_json(p.actor_id),
        'body', case when p.deleted_at is null and p.visibility = 'PRIVATE' then '（仅作者自己可见，不显示正文）' else p.body end,
        'source', p.source, 'createdAt', p.created_at, 'deletedAt', p.deleted_at,
        'removedByAdmin', p.deleted_at is not null and p.body = companion_private.admin_removed_text()) as item
      from public.community_posts p join public.community_actors a on a.id = p.actor_id where a.owner_id = o.id
      order by p.created_at desc, p.id desc limit 30) x), '[]'),
    'comments', coalesce((select jsonb_agg(x.item order by x.created_at desc, x.id desc) from (
      select c.created_at, c.id, jsonb_build_object('id', c.id, 'postId', c.post_id,
        'author', companion_private.community_actor_json(c.actor_id),
        'body', case when c.deleted_at is null and exists(select 1 from public.community_posts p where p.id = c.post_id and p.visibility = 'PRIVATE')
          then '（在一条仅作者自己可见的帖子下，不显示正文）' else c.body end,
        'source', c.source, 'createdAt', c.created_at, 'deletedAt', c.deleted_at,
        'removedByAdmin', c.deleted_at is not null and c.body = companion_private.admin_removed_text()) as item
      from public.community_comments c join public.community_actors a on a.id = c.actor_id where a.owner_id = o.id
      order by c.created_at desc, c.id desc limit 30) x), '[]'))
  from public.owners o join auth.users u on u.id = o.auth_user_id where o.id = p_owner
$$;

create or replace function public.home_changes(p_companion uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare c uuid := companion_private.owned_companion(p_companion); actor uuid := companion_private.companion_actor(c);
  -- The Owner's own identities: their likes and comments are not "from others".
  mine uuid[] := array(select id from public.community_actors where owner_id = companion_private.chat_owner());
  z text := companion_private.home_zone(c); seen timestamptz; since timestamptz; items jsonb := '[]'; n integer; m integer; latest uuid;
  chat companion_private.chats%rowtype; monday timestamptz := date_trunc('week', now() at time zone z) at time zone z;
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
    'weeklyDue', (seen is null or seen < monday) and exists(select 1 from public.companions where id = c and created_at < monday));
end $$;

insert into companion_private.schema_migrations(name) values ('202612230143_private_posts_and_first_week');
commit;
