CREATE OR REPLACE FUNCTION public.home_changes(p_companion uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$
;
-- called by: companion_api
