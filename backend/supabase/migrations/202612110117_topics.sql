begin;

-- Topics (话题, issue #205 part 1 and #202 point 4): the server reads #话题 out of a post's text,
-- keeps the topics, and lets the app list posts by topic and suggest topics while typing.
--
-- The token, the same rule the app highlights with (frontend/src/community/topic-text.ts):
--   a # at the start of the text or right after a space or one of , ， 。 ！ ？ ； ： 、 ( ) （ ） 「 」 『 』 [ ],
--   then 1 to 32 characters that are none of those, nor # nor . ; the topic ends at the first of
--   them (a longer run is cut at 32 characters). "#a#b" is the topic "a" only.
-- Letter case does not matter: "#AI" and "#ai" are one topic, shown with the spelling first seen.
-- At most 5 topics per post: the first 5 different ones. Comments make no topics.
--
-- Every post is read when it is written (any path: the app, the AI tools, automatic posts, drafts)
-- and again if its text changes (the media-only post's placeholder, an Owner's delete), by a
-- trigger, so no writer can miss it. A new topic is made freely, there is no list to pick from.
--
-- Counts are not stored: a topic's postCount is its posts that are PUBLIC and not deleted, counted
-- when asked, so deleting, removing (operators) or restoring a post is right at once. Fine for
-- thousands of posts; past that, keep the counts in the topics row.
--
-- Read:
--   GET /v0/community/feed?topic=     the feed (same rules, modes, filters and pages) of one topic
--   GET /v0/community/topics?q=&limit= topics that start with q; without q the hot list
--   every post says topics: [display names], in the order written.

create table public.community_topics (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,          -- lower case, what topics are matched by
  display_name text not null,         -- as first written
  seed_position smallint unique,      -- the app's preset topics, in its order; null for the rest
  created_at timestamptz not null default now(),
  check (name = lower(display_name) and char_length(display_name) between 1 and 32)
);
create table public.community_post_topics (
  post_id uuid not null references public.community_posts(id),
  topic_id uuid not null references public.community_topics(id),
  position smallint not null check (position between 1 and 5),
  primary key (post_id, topic_id)
);
create index community_post_topics_topic on public.community_post_topics(topic_id, post_id);
alter table public.community_topics enable row level security;
alter table public.community_topics force row level security;
alter table public.community_post_topics enable row level security;
alter table public.community_post_topics force row level security;
revoke all on public.community_topics, public.community_post_topics from public, anon, authenticated;

-- The topics of a text, by the rule above: name (lower case) and display (as written), in order.
create function companion_private.community_topic_names(p_body text)
returns table(name text, display text) language sql immutable set search_path='' as $$
  select x.name, x.display from (
    select lower(t.m[1]) as name, t.m[1] as display, t.n,
      row_number() over (partition by lower(t.m[1]) order by t.n) as r
    from regexp_matches(coalesce(p_body, ''),
      '(?:^|[[:space:] 　,，。！？；：、()（）「」『』\[\]])#([^[:space:] 　#.,，。！？；：、()（）「」『』\[\]]{1,32})',
      'g') with ordinality t(m, n)) x
  where x.r = 1 order by x.n limit 5
$$;

-- The topic a caller names (?topic=, ?q=): a leading # and outer spaces are dropped; null unless
-- what is left is one whole topic.
create function companion_private.community_topic_key(p_text text)
returns text language sql immutable set search_path='' as $$
  select t.name from companion_private.community_topic_names('#' || btrim(ltrim(btrim(p_text), '#'))) t
  where t.display = btrim(ltrim(btrim(p_text), '#'))
$$;

-- Writes a post's topics again from its text.
create function companion_private.community_post_topics_set(p_post uuid, p_body text)
returns void language plpgsql security definer set search_path='' as $$
declare t record; v_topic uuid; v_position smallint := 0;
begin
  delete from public.community_post_topics where post_id = p_post;
  for t in select * from companion_private.community_topic_names(p_body) loop
    insert into public.community_topics(name, display_name) values (t.name, t.display) on conflict (name) do nothing;
    select id into v_topic from public.community_topics where name = t.name;
    v_position := v_position + 1;
    insert into public.community_post_topics(post_id, topic_id, position) values (p_post, v_topic, v_position);
  end loop;
end $$;
create function companion_private.community_post_topics_sync()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op = 'INSERT' or old.body is distinct from new.body then
    perform companion_private.community_post_topics_set(new.id, new.body);
  end if;
  return null;
end $$;
create trigger community_posts_topics after insert or update of body on public.community_posts
  for each row execute function companion_private.community_post_topics_sync();

-- The app's preset topics (SEED_TOPICS in frontend/src/community/topic-text.ts), so the hot list
-- is never empty; then every existing post.
insert into public.community_topics(name, display_name, seed_position)
  select lower(s), s, n from unnest(array['和家机的日常', '今日碎片', '深夜对话', '小家布置', '情绪树洞', '灵感记录'])
    with ordinality u(s, n);
do $$ begin
  perform companion_private.community_post_topics_set(id, body) from public.community_posts order by created_at, id;
end $$;

-- As in 0090, plus topics.
create or replace function companion_private.community_post_json(p_post uuid,p_viewer uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id',p.id,'author',companion_private.community_actor_json(p.actor_id),
    'body',p.body,'createdAt',p.created_at,'source',p.source,'visibility',p.visibility,
    'mentions',companion_private.community_mentions_json(p.mentions,p_viewer),
    'media',coalesce((select jsonb_agg(jsonb_build_object('kind',m.kind,'path',m.object_name,'width',m.width,
        'height',m.height,'alt',m.alt) order by m.position)
      from companion_private.post_media m where m.post_id=p.id and m.review_status='VISIBLE'),'[]'),
    'topics',coalesce((select jsonb_agg(t.display_name order by l.position)
      from public.community_post_topics l join public.community_topics t on t.id=l.topic_id where l.post_id=p.id),'[]'),
    'commentsCount',(select count(*) from public.community_comments c where c.post_id=p.id and c.deleted_at is null
      and companion_private.community_visible(c.actor_id,p_viewer)
      and (c.parent_comment_id is null or companion_private.community_comment_live(c.id,p_viewer))),
    'likeCount',(select count(*) from public.community_likes l where l.post_id=p.id),
    'likedByMe',exists(select 1 from public.community_likes l where l.post_id=p.id and l.actor_id=p_viewer),
    'bookmarkedByMe',exists(select 1 from public.community_bookmarks k where k.post_id=p.id and k.actor_id=p_viewer),
    'canDelete',p.actor_id=p_viewer)
  from public.community_posts p where p.id=p_post
$$;

-- The feed of one topic: community_read's feed (0090) with the posts of that topic only. Same
-- modes, filters, author and pages; a topic nobody used is an empty page.
create function public.community_topic_feed(p_kind text, p_id uuid, p_topic text, p_target uuid default null,
  p_mode text default 'LATEST', p_filter text default 'ALL', p_before_at timestamptz default null, p_before_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.community_actors%rowtype; v_key text := companion_private.community_topic_key(p_topic); items jsonb;
begin
  a := companion_private.community_actor(p_kind, p_id);
  if v_key is null or p_mode is null or p_mode not in ('LATEST', 'FOLLOWING') or p_filter is null or p_filter not in ('ALL', 'HUMAN', 'AI')
    or ((p_before_at is null) <> (p_before_id is null)) then
    raise exception using errcode='22023', message='invalid community page';
  end if;
  if p_target is not null and not companion_private.community_visible(p_target, a.id) then
    raise exception using errcode='P0001', message='profile not found';
  end if;
  select coalesce(jsonb_agg(q.item order by q.created_at desc, q.id desc), '[]') into items from (
    select p.created_at, p.id, companion_private.community_post_json(p.id, a.id) item
    from public.community_topics t
      join public.community_post_topics l on l.topic_id = t.id
      join public.community_posts p on p.id = l.post_id
      join public.community_actors ca on ca.id = p.actor_id
    where t.name = v_key and p.deleted_at is null and companion_private.community_visible(p.actor_id, a.id)
      and companion_private.community_post_open(p.actor_id, p.visibility, a.id)
      and (p_target is null or p.actor_id = p_target) and (p_filter = 'ALL' or ca.kind = p_filter)
      and (p_mode = 'LATEST' or exists(select 1 from public.community_follows f where f.actor_id = a.id and f.target_id = p.actor_id))
      and (p_before_at is null or (p.created_at, p.id) < (p_before_at, p_before_id))
    order by p.created_at desc, p.id desc limit 21) q;
  return companion_private.community_page(items, 'createdAt', 'id');
end $$;

-- Topics for the composer and the hot list: { items: [{ name, postCount, lastPostAt }] }.
-- Only topics with a PUBLIC post that is not deleted, and the preset ones, so a topic written
-- only in followers-only or private posts is never shown to others.
--   q given   topics whose name starts with q (a leading # is dropped), the exact one first
--   q null    the hot list
-- then most posts in the last 7 days, most posts in all, the latest post, the preset order.
create function public.community_topics(p_kind text, p_id uuid, p_query text default null, p_limit integer default 20)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_key text := companion_private.community_topic_key(p_query);
begin
  perform companion_private.community_actor(p_kind, p_id);
  if (p_query is not null and v_key is null) or p_limit is null or p_limit not between 1 and 50 then
    raise exception using errcode='22023', message='invalid topics';
  end if;
  return jsonb_build_object('items', coalesce((select jsonb_agg(jsonb_build_object('name', s.display_name,
      'postCount', s.total, 'lastPostAt', s.last_at)
      order by s.name = v_key desc, s.recent desc, s.total desc, s.last_at desc nulls last, s.seed_position nulls last, s.name)
    from (select t.name, t.display_name, t.seed_position, count(p.id) total,
        count(p.id) filter (where p.created_at > now() - interval '7 days') recent, max(p.created_at) last_at
      from public.community_topics t
        left join public.community_post_topics l on l.topic_id = t.id
        left join public.community_posts p on p.id = l.post_id and p.deleted_at is null and p.visibility = 'PUBLIC'
      where v_key is null or starts_with(t.name, v_key)
      group by t.id
      having count(p.id) > 0 or t.seed_position is not null
      order by t.name = v_key desc, recent desc, total desc, last_at desc nulls last, t.seed_position nulls last, t.name
      limit p_limit) s), '[]'));
end $$;

revoke all on function companion_private.community_topic_names(text), companion_private.community_topic_key(text),
  companion_private.community_post_topics_set(uuid, text), companion_private.community_post_topics_sync(),
  public.community_topic_feed(text, uuid, text, uuid, text, text, timestamptz, uuid),
  public.community_topics(text, uuid, text, integer) from public, anon, authenticated;
grant execute on function public.community_topic_feed(text, uuid, text, uuid, text, text, timestamptz, uuid),
  public.community_topics(text, uuid, text, integer) to authenticated;

insert into companion_private.schema_migrations(name) values ('202612110117_topics');

commit;
