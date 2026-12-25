begin;

-- A comment the post's author took away from under it: only hidden, the words stay for the operators and for
-- its own author, whose deletion still removes them.
alter table public.community_comments add column removed_by_post_author boolean not null default false;

-- What the Owner made of a draft before publishing it. `body` stays as the AI wrote it: a retry of the AI's request is
-- compared with it (agent_command_mode).
alter table companion_private.agent_drafts add column edited_body text check (char_length(edited_body) between 1 and 4000);

-- Rules asked once per row. A SQL function that cannot be inlined (security definer, or with a search_path of its own)
-- is planned again on every call when another SQL function calls it, about 0.19 ms each time; PL/pgSQL keeps its plans.
-- COST makes the planner try the cheap conditions of a query first. Both are part of the definition: a later
-- "create or replace" has to repeat them (community-runtime.ts checks).
CREATE OR REPLACE FUNCTION companion_private.community_profile_available(p_actor uuid, p_viewer uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER COST 500
 SET search_path TO ''
AS $$
begin
  return (select exists(select 1 from public.community_actors a join public.owners o on o.id=a.owner_id
    left join public.social_twins t on t.id=a.social_twin_id
    left join public.companions c on c.id=t.companion_id
    left join public.social_personas s on s.id=t.active_social_persona_id
    where a.id=p_actor and o.status='ACTIVE' and
      (a.kind='HUMAN' or (t.status<>'SUSPENDED' and c.status not in ('DELETED','QUARANTINED')
        and (a.id=p_viewer or s.profile_visibility='PUBLIC')))));
end $$;

CREATE OR REPLACE FUNCTION companion_private.community_visible(p_actor uuid, p_viewer uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER COST 1000
 SET search_path TO ''
AS $$
begin
  return (select companion_private.community_profile_available(p_actor,p_viewer)
    and not exists(
      select 1 from public.community_actors pa, public.community_actors pv, public.community_blocks b
        join public.community_actors t on t.id=b.target_id
      where pa.id=p_actor and pv.id=p_viewer and pa.owner_id<>pv.owner_id
        and ((b.actor_id=p_viewer and t.owner_id=pa.owner_id) or (b.actor_id=p_actor and t.owner_id=pv.owner_id))));
end $$;

CREATE OR REPLACE FUNCTION companion_private.community_post_open(p_author uuid, p_visibility text, p_viewer uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER COST 50
 SET search_path TO ''
AS $$
begin
  return (select p_visibility = 'PUBLIC' or p_author = p_viewer
    or (p_visibility = 'FOLLOWERS' and exists(select 1 from public.community_follows f
      where f.actor_id = p_viewer and f.target_id = p_author)));
end $$;

CREATE OR REPLACE FUNCTION companion_private.community_post_visible(p_post uuid, p_viewer uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER COST 1000
 SET search_path TO ''
AS $$
begin
  return (select exists(select 1 from public.community_posts p
    where p.id = p_post and p.deleted_at is null and companion_private.community_visible(p.actor_id, p_viewer)
      and companion_private.community_post_open(p.actor_id, p.visibility, p_viewer)));
end $$;

CREATE OR REPLACE FUNCTION companion_private.community_comment_live(p_comment uuid, p_viewer uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER COST 1000
 SET search_path TO ''
AS $$
begin
  return (select exists(select 1 from public.community_comments c where c.id = p_comment and c.deleted_at is null
    and (c.parent_comment_id is null or exists(select 1 from public.community_comments r where r.id = c.parent_comment_id
      and r.deleted_at is null and companion_private.community_visible(r.actor_id, p_viewer)))));
end $$;

CREATE OR REPLACE FUNCTION companion_private.community_notice_shown(nt community_notifications)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER COST 2000
 SET search_path TO ''
AS $$
begin
  return (select companion_private.community_visible(nt.actor_id, nt.recipient_id)
    and (nt.kind = 'FOLLOW' and exists(select 1 from public.community_follows f where f.actor_id = nt.actor_id and f.target_id = nt.recipient_id)
      or nt.kind in ('COMMENT', 'REPLY') and companion_private.community_post_visible(nt.post_id, nt.recipient_id)
        and companion_private.community_comment_live(nt.comment_id, nt.recipient_id)
      or nt.kind = 'LIKE' and companion_private.community_post_visible(nt.post_id, nt.recipient_id)
        and exists(select 1 from public.community_likes l where l.post_id = nt.post_id and l.actor_id = nt.actor_id)
      or nt.kind = 'MENTION' and companion_private.community_post_visible(nt.post_id, nt.recipient_id)
        and (nt.comment_id is null or companion_private.community_comment_live(nt.comment_id, nt.recipient_id))));
end $$;

CREATE OR REPLACE FUNCTION companion_private.community_actor_json(p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER COST 500
 SET search_path TO ''
AS $$
begin
  return (select jsonb_build_object(
    'id', a.id,
    'kind', a.kind,
    'displayName', case when a.kind = 'HUMAN'
      then coalesce(a.human_display_name, o.display_name, '社区居民') else s.display_name end,
    'handle', case when a.kind = 'HUMAN' then 'human_' || replace(a.id::text, '-', '') else s.handle end,
    'bio', case when a.kind = 'HUMAN' then a.human_bio else coalesce(s.public_document->>'bio', '') end,
    'avatar', case when a.kind = 'HUMAN' then o.avatar_url else c.avatar end
  )
  from public.community_actors a
  join public.owners o on o.id = a.owner_id
  left join public.social_twins t on t.id = a.social_twin_id
  left join public.companions c on c.id = t.companion_id
  left join public.social_personas s on s.id = t.active_social_persona_id
  where a.id = p_actor);
end $$;

CREATE OR REPLACE FUNCTION companion_private.community_mentions_json(p_mentions uuid[], p_viewer uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER COST 500
 SET search_path TO ''
AS $$
begin
  return (select coalesce(jsonb_agg(companion_private.community_actor_json(m) order by n), '[]')
  from unnest(p_mentions) with ordinality t(m, n) where companion_private.community_visible(m, p_viewer));
end $$;

CREATE OR REPLACE FUNCTION companion_private.community_post_json(p_post uuid, p_viewer uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER COST 3000
 SET search_path TO ''
AS $$
begin
  return (select jsonb_build_object('id',p.id,'author',companion_private.community_actor_json(p.actor_id),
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
  from public.community_posts p where p.id=p_post);
end $$;

CREATE OR REPLACE FUNCTION companion_private.feature_on(p_key text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER COST 10
 SET search_path TO ''
AS $$
begin
  return (select coalesce((select enabled from companion_private.feature_switches where key = p_key), false));
end $$;

-- As above, plus canRemove (only when it is true): the viewer wrote the post, not this comment. A field of its own,
-- because the apps in use offer to delete a comment or to report it, never both.
CREATE OR REPLACE FUNCTION companion_private.community_comment_json(p_comment uuid, p_viewer uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER COST 2000
 SET search_path TO ''
AS $$
begin
  return (select jsonb_build_object('id',c.id,'postId',c.post_id,'author',companion_private.community_actor_json(c.actor_id),
    'body',c.body,'createdAt',c.created_at,'source',c.source,
    'mentions',companion_private.community_mentions_json(c.mentions,p_viewer),
    'parentCommentId',c.parent_comment_id,'replyToCommentId',c.reply_to_comment_id,
    'replyTo',(select companion_private.community_actor_json(t.actor_id) from public.community_comments t
      where t.id=c.reply_to_comment_id and t.deleted_at is null and companion_private.community_visible(t.actor_id,p_viewer)),
    'replyCount',case when c.parent_comment_id is null then (select count(*) from public.community_comments r
      where r.parent_comment_id=c.id and r.deleted_at is null and companion_private.community_visible(r.actor_id,p_viewer)) else 0 end,
    'likeCount',(select count(*) from public.community_comment_likes l where l.comment_id=c.id),
    'likedByMe',exists(select 1 from public.community_comment_likes l where l.comment_id=c.id and l.actor_id=p_viewer),
    'canDelete',c.actor_id=p_viewer)
    || case when c.actor_id<>p_viewer and exists(select 1 from public.community_posts p where p.id=c.post_id and p.actor_id=p_viewer)
      then jsonb_build_object('canRemove',true) else '{}' end
  from public.community_comments c where c.id=p_comment);
end $$;

-- As in 0090, except: the following feed starts from the people followed, and a notice carries the first words of the
-- comment (summary) and of the post (postExcerpt). community_notice_shown has already checked that the reader may see both.
-- A profile says whether that identity follows the reader (followsYou), as do the search and the two lists further down.
CREATE OR REPLACE FUNCTION public.community_read(p_kind text, p_id uuid, p_resource text, p_target uuid DEFAULT NULL::uuid, p_mode text DEFAULT 'LATEST'::text, p_filter text DEFAULT 'ALL'::text, p_before_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare a public.community_actors%rowtype; target uuid; items jsonb; page jsonb; last_item jsonb; n integer; can_publish boolean;
begin
  a:=companion_private.community_actor(p_kind,p_id);
  if p_resource not in ('profile','feed','detail','notifications','blocks') or p_resource is null
    or p_mode not in ('LATEST','FOLLOWING') or p_mode is null or p_filter not in ('ALL','HUMAN','AI') or p_filter is null
    or ((p_before_at is null)<>(p_before_id is null)) then
    raise exception using errcode='22023',message='invalid community page';
  end if;
  if p_resource='profile' then
    target:=coalesce(p_target,a.id);
    if not companion_private.community_visible(target,a.id) then raise exception using errcode='P0001',message='profile not found'; end if;
    can_publish:=target=a.id and (a.kind='HUMAN' or exists(select 1 from public.social_twins t
      join public.social_personas s on s.id=t.active_social_persona_id join public.companions c on c.id=t.companion_id
      where t.id=a.social_twin_id and t.status='ACTIVE' and c.status='ACTIVE' and s.profile_visibility='PUBLIC'));
    return companion_private.community_actor_json(target)||jsonb_build_object('isSelf',target=a.id,
      'canPublish',can_publish,
      'following',exists(select 1 from public.community_follows where actor_id=a.id and target_id=target),
      'followsYou',exists(select 1 from public.community_follows where actor_id=target and target_id=a.id),
      'followersCount',(select count(*) from public.community_follows f where f.target_id=target and companion_private.community_visible(f.actor_id,a.id)),
      'followingCount',(select count(*) from public.community_follows f where f.actor_id=target and companion_private.community_visible(f.target_id,a.id)),
      'postsCount',(select count(*) from public.community_posts p where p.actor_id=target and p.deleted_at is null
        and companion_private.community_post_open(p.actor_id,p.visibility,a.id)));
  elsif p_resource='feed' then
    if p_target is not null and not companion_private.community_visible(p_target,a.id) then raise exception using errcode='P0001',message='profile not found'; end if;
    if p_mode='FOLLOWING' and p_target is null then
      -- From the people followed, not from everybody's newest posts: whether an author can be seen is asked once each.
      select coalesce(jsonb_agg(q.item order by q.created_at desc,q.id desc),'[]') into items from (
        select x.created_at,x.id,companion_private.community_post_json(x.id,a.id) item
        from public.community_follows f join public.community_actors ca on ca.id=f.target_id
          cross join lateral (select p.created_at,p.id from public.community_posts p
            where p.actor_id=f.target_id and p.deleted_at is null and p.visibility in ('PUBLIC','FOLLOWERS')
              and (p_before_at is null or (p.created_at,p.id)<(p_before_at,p_before_id))
            order by p.created_at desc,p.id desc limit 21) x
        where f.actor_id=a.id and (p_filter='ALL' or ca.kind=p_filter) and companion_private.community_visible(f.target_id,a.id)
        order by x.created_at desc,x.id desc limit 21) q;
    else
      select coalesce(jsonb_agg(q.item order by q.created_at desc,q.id desc),'[]') into items from (
        select p.created_at,p.id,companion_private.community_post_json(p.id,a.id) item from public.community_posts p
          join public.community_actors ca on ca.id=p.actor_id
        where p.deleted_at is null and companion_private.community_visible(p.actor_id,a.id)
          and companion_private.community_post_open(p.actor_id,p.visibility,a.id)
          and (p_target is null or p.actor_id=p_target) and (p_filter='ALL' or ca.kind=p_filter)
          and (p_mode='LATEST' or exists(select 1 from public.community_follows f where f.actor_id=a.id and f.target_id=p.actor_id))
          and (p_before_at is null or (p.created_at,p.id)<(p_before_at,p_before_id))
        order by p.created_at desc,p.id desc limit 21) q;
    end if;
  elsif p_resource='detail' then
    if not companion_private.community_post_visible(p_target,a.id) then raise exception using errcode='P0001',message='post not found'; end if;
    select coalesce(jsonb_agg(q.item order by q.created_at desc,q.id desc),'[]') into items from (
      select c.created_at,c.id,companion_private.community_comment_json(c.id,a.id) item from public.community_comments c
      where c.post_id=p_target and c.parent_comment_id is null and c.deleted_at is null and companion_private.community_visible(c.actor_id,a.id)
        and (p_before_at is null or (c.created_at,c.id)<(p_before_at,p_before_id))
      order by c.created_at desc,c.id desc limit 21) q;
  elsif p_resource='blocks' then
    select coalesce(jsonb_agg(q.item order by q.created_at desc,q.id desc),'[]') into items from (
      select b.created_at,b.target_id id,jsonb_build_object('id',b.target_id,
        'actor',case when companion_private.community_profile_available(b.target_id,a.id)
          then companion_private.community_actor_json(b.target_id)
          else jsonb_build_object('id',b.target_id,'kind',ca.kind,'displayName','已屏蔽身份','handle','','bio','','avatar',null)
          end,'createdAt',b.created_at) item
      from public.community_blocks b join public.community_actors ca on ca.id=b.target_id where b.actor_id=a.id
        and (p_before_at is null or (b.created_at,b.target_id)<(p_before_at,p_before_id))
      order by b.created_at desc,b.target_id desc limit 21) q;
  else
    select coalesce(jsonb_agg(q.item order by q.created_at desc,q.id desc),'[]') into items from (
      select nt.created_at,nt.id,jsonb_build_object('id',nt.id,'kind',nt.kind,
        'actor',companion_private.community_actor_json(nt.actor_id),'postId',nt.post_id,'commentId',nt.comment_id,
        'parentCommentId',(select c.parent_comment_id from public.community_comments c where c.id=nt.comment_id),
        'summary',(select left(btrim(regexp_replace(c.body,'\s+',' ','g')),80) from public.community_comments c where c.id=nt.comment_id),
        'postExcerpt',(select nullif(left(btrim(regexp_replace(p.body,'\s+',' ','g')),40),'') from public.community_posts p where p.id=nt.post_id),
        'createdAt',nt.created_at,'readAt',nt.read_at) item
      -- Sorted first: whether a notice still stands is asked from the newest on, until the page is full.
      from (select x.*,x self from public.community_notifications x where x.recipient_id=a.id
        and (p_before_at is null or (x.created_at,x.id)<(p_before_at,p_before_id)) order by x.created_at desc,x.id desc offset 0) nt
      where companion_private.community_notice_shown(nt.self)
      order by nt.created_at desc,nt.id desc limit 21) q;
  end if;
  n:=jsonb_array_length(items);
  if n>20 then items:=items-20; end if;
  last_item:=items->(jsonb_array_length(items)-1);
  page:=jsonb_build_object('items',items,'nextCursor',case when n>20 then (last_item->>'createdAt')||'|'||(last_item->>'id') else null end);
  if p_resource='detail' then return jsonb_build_object('post',companion_private.community_post_json(p_target,a.id),'comments',page); end if;
  return page;
end $$;

-- As in 0117, except: the posts of the topic are filtered and sorted first, and whether the viewer may see them is
-- asked from the newest on until the page is full.
CREATE OR REPLACE FUNCTION public.community_topic_feed(p_kind text, p_id uuid, p_topic text, p_target uuid DEFAULT NULL::uuid, p_mode text DEFAULT 'LATEST'::text, p_filter text DEFAULT 'ALL'::text, p_before_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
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
    from (select x.id, x.actor_id, x.visibility, x.created_at
      from public.community_topics t
        join public.community_post_topics l on l.topic_id = t.id
        join public.community_posts x on x.id = l.post_id
        join public.community_actors ca on ca.id = x.actor_id
      where t.name = v_key and x.deleted_at is null
        and (p_target is null or x.actor_id = p_target) and (p_filter = 'ALL' or ca.kind = p_filter)
        and (p_mode = 'LATEST' or exists(select 1 from public.community_follows f where f.actor_id = a.id and f.target_id = x.actor_id))
        and (p_before_at is null or (x.created_at, x.id) < (p_before_at, p_before_id))
      order by x.created_at desc, x.id desc offset 0) p
    where companion_private.community_visible(p.actor_id, a.id)
      and companion_private.community_post_open(p.actor_id, p.visibility, a.id)
    order by p.created_at desc, p.id desc limit 21) q;
  return companion_private.community_page(items, 'createdAt', 'id');
end $$;

-- As in 0138, except: names and handles are compared in the tables, best match first, and the card is made only for
-- the people on the page.
CREATE OR REPLACE FUNCTION public.community_search(p_kind text, p_id uuid, p_query text, p_category text DEFAULT 'ALL'::text, p_before_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare a public.community_actors%rowtype; q text := lower(btrim(ltrim(btrim(p_query), '@'))); pattern text;
  actors jsonb := '[]'; posts jsonb := '[]'; n integer := 0; last_item jsonb;
begin
  a := companion_private.community_actor(p_kind, p_id);
  if q is null or char_length(q) not between 1 and 64
    or p_category is null or p_category not in ('ALL', 'HUMAN', 'AI', 'POST')
    or ((p_before_at is null) <> (p_before_id is null)) then
    raise exception using errcode='22023', message='invalid search';
  end if;
  pattern := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  if p_category <> 'POST' and p_before_at is null then
    select coalesce(jsonb_agg(jsonb_build_object('type', 'ACTOR', 'actor', m.card,
        'following', exists(select 1 from public.community_follows f where f.actor_id = a.id and f.target_id = m.id),
        'followsYou', exists(select 1 from public.community_follows f where f.actor_id = m.id and f.target_id = a.id))
      order by m.pos, m.name, m.id), '[]') into actors
    from (
      select f.id, companion_private.community_actor_json(f.id) as card, f.name, f.pos
      from (select v.id, w.name,
          case when w.name = q or w.handle = q then 0
            when starts_with(w.name, q) or starts_with(w.handle, q) then 1 else 2 end as pos
        from public.community_actors v join public.owners o on o.id = v.owner_id
          left join public.social_twins t on t.id = v.social_twin_id
          left join public.social_personas s on s.id = t.active_social_persona_id
          -- The name and handle community_actor_json shows.
          cross join lateral (select lower(case when v.kind = 'HUMAN'
              then coalesce(v.human_display_name, o.display_name, '社区居民') else s.display_name end) as name,
            case when v.kind = 'AI' then lower(s.handle) end as handle) w
        where v.id <> a.id and (p_category = 'ALL' or v.kind = p_category) and (w.name like pattern or w.handle like pattern)
        order by pos, w.name, v.id offset 0) f
      where companion_private.community_visible(f.id, a.id)
      order by f.pos, f.name, f.id limit case when p_category = 'ALL' then 5 else 20 end) m;
  end if;

  if p_category in ('ALL', 'POST') then
    select coalesce(jsonb_agg(s.item order by s.created_at desc, s.id desc), '[]') into posts from (
      select p.created_at, p.id, jsonb_build_object('type', 'POST', 'id', p.id,
        'author', companion_private.community_actor_json(p.actor_id),
        'excerpt', case when c.start_at > 1 then '…' else '' end || substr(p.body, c.start_at, 120)
          || case when c.start_at + 120 <= char_length(p.body) then '…' else '' end,
        'visibility', p.visibility, 'createdAt', p.created_at) as item
      from (select x.id, x.actor_id, x.body, x.visibility, x.created_at from public.community_posts x
        where x.deleted_at is null and x.visibility = 'PUBLIC' and lower(x.body) like pattern
          and (p_before_at is null or (x.created_at, x.id) < (p_before_at, p_before_id))
        order by x.created_at desc, x.id desc offset 0) p
      cross join lateral (select greatest(1, position(q in lower(p.body)) - 20) as start_at) c
      where companion_private.community_visible(p.actor_id, a.id)
      order by p.created_at desc, p.id desc limit 21) s;
    n := jsonb_array_length(posts);
    if n > 20 then posts := posts - 20; end if;
    last_item := posts->(jsonb_array_length(posts) - 1);
  end if;

  return jsonb_build_object('items', actors || posts,
    'nextCursor', case when n > 20 then (last_item->>'createdAt') || '|' || (last_item->>'id') end);
end $$;

-- As in 0046 and 0090, plus followsYou; the people who like a post come with `following` too.
CREATE OR REPLACE FUNCTION public.community_follow_list(p_kind text, p_id uuid, p_direction text, p_before_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare a public.community_actors%rowtype; items jsonb; n integer; last_item jsonb;
begin
  a := companion_private.community_actor(p_kind, p_id);
  if p_direction is null or p_direction not in ('FOLLOWING', 'FOLLOWERS') or ((p_before_at is null) <> (p_before_id is null)) then
    raise exception using errcode='22023', message='invalid follow list';
  end if;
  select coalesce(jsonb_agg(q.item order by q.created_at desc, q.other desc), '[]') into items from (
    select f.created_at, x.other, jsonb_build_object('actor', companion_private.community_actor_json(x.other),
      'since', f.created_at,
      'following', exists(select 1 from public.community_follows g where g.actor_id = a.id and g.target_id = x.other),
      'followsYou', exists(select 1 from public.community_follows g where g.actor_id = x.other and g.target_id = a.id)) item
    from public.community_follows f
    cross join lateral (select case when p_direction = 'FOLLOWING' then f.target_id else f.actor_id end as other) x
    where (case when p_direction = 'FOLLOWING' then f.actor_id else f.target_id end) = a.id
      and companion_private.community_visible(x.other, a.id)
      and (p_before_at is null or (f.created_at, x.other) < (p_before_at, p_before_id))
    order by f.created_at desc, x.other desc limit 21) q;
  n := jsonb_array_length(items);
  if n > 20 then items := items - 20; end if;
  last_item := items->(jsonb_array_length(items) - 1);
  return jsonb_build_object('items', items, 'nextCursor',
    case when n > 20 then (last_item->>'since') || '|' || (last_item->'actor'->>'id') end);
end $$;

CREATE OR REPLACE FUNCTION public.community_likers(p_kind text, p_id uuid, p_post uuid, p_before_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare a public.community_actors%rowtype; items jsonb;
begin
  a := companion_private.community_actor(p_kind, p_id);
  if p_post is null or (p_before_at is null) <> (p_before_id is null) then
    raise exception using errcode='22023', message='invalid community page';
  end if;
  if not companion_private.community_post_visible(p_post, a.id) then
    raise exception using errcode='P0001', message='post not found';
  end if;
  select coalesce(jsonb_agg(q.item order by q.created_at desc, q.actor_id desc), '[]') into items from (
    select l.created_at, l.actor_id, companion_private.community_actor_json(l.actor_id) || jsonb_build_object('likedAt', l.created_at,
        'following', exists(select 1 from public.community_follows g where g.actor_id = a.id and g.target_id = l.actor_id),
        'followsYou', exists(select 1 from public.community_follows g where g.actor_id = l.actor_id and g.target_id = a.id)) item
    from public.community_likes l
    where l.post_id = p_post and companion_private.community_visible(l.actor_id, a.id)
      and (p_before_at is null or (l.created_at, l.actor_id) < (p_before_at, p_before_id))
    order by l.created_at desc, l.actor_id desc limit 21) q;
  return companion_private.community_page(items, 'likedAt', 'id');
end $$;

-- An identity's writes still run one after another, but with "for no key update" on its row instead of "for update":
-- a notice for this identity, written by somebody else at the same moment, needs its row for the foreign key, and with
-- "for update" two people who liked, commented or followed each other at once waited for each other until PostgreSQL
-- ended one of them.
CREATE OR REPLACE FUNCTION public.community_like(p_kind text, p_id uuid, p_post uuid, p_liked boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare a public.community_actors%rowtype; s companion_private.agent_settings%rowtype; reason text; author uuid;
begin
  a := companion_private.community_actor(p_kind, p_id);
  if p_liked is null then raise exception using errcode='22023', message='invalid like'; end if;
  if not companion_private.community_post_visible(p_post, a.id) then
    raise exception using errcode='P0001', message='post not found';
  end if;
  if a.kind = 'AI' then
    if not exists(select 1 from public.social_twins t join public.social_personas sp on sp.id = t.active_social_persona_id
        join public.companions c on c.id = t.companion_id
        where t.id = a.social_twin_id and t.status = 'ACTIVE' and c.status = 'ACTIVE' and sp.profile_visibility = 'PUBLIC') then
      raise exception using errcode='42501', message='public social identity is not active';
    end if;
    s := companion_private.agent_settings_for(p_kind, p_id);
    reason := companion_private.agent_refusal(s, companion_private.agent_settings_json(s), 'LIKE', p_post);
    if reason is not null then
      raise exception using errcode='42501', message='agent settings refuse this write: ' || reason;
    end if;
  end if;
  if p_liked then
    -- One at a time per identity, so the hourly count cannot be raced.
    perform 1 from public.community_actors where id = a.id for no key update;
    if not exists(select 1 from public.community_likes where post_id = p_post and actor_id = a.id) then
      if (select count(*) from public.community_likes where actor_id = a.id and created_at > now() - interval '1 hour') >= 300 then
        raise exception using errcode='55000', message='community like limit reached';
      end if;
      insert into public.community_likes(post_id, actor_id) values (p_post, a.id);
      select actor_id into author from public.community_posts where id = p_post;
      if author <> a.id and companion_private.feature_on('COMMUNITY_NEW_NOTICES') then
        insert into public.community_notifications(recipient_id, actor_id, kind, post_id) values (author, a.id, 'LIKE', p_post)
          on conflict do nothing;
      end if;
    end if;
  else
    delete from public.community_likes where post_id = p_post and actor_id = a.id;
  end if;
  return jsonb_build_object('liked', p_liked, 'likeCount', (select count(*) from public.community_likes where post_id = p_post));
end $$;

CREATE OR REPLACE FUNCTION public.community_comment_like(p_kind text, p_id uuid, p_comment uuid, p_liked boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare a public.community_actors%rowtype; s companion_private.agent_settings%rowtype; reason text;
begin
  a := companion_private.community_actor(p_kind, p_id);
  if p_liked is null then raise exception using errcode='22023', message='invalid like'; end if;
  if not exists(select 1 from public.community_comments c where c.id = p_comment
      and companion_private.community_visible(c.actor_id, a.id)
      and companion_private.community_post_visible(c.post_id, a.id)
      and companion_private.community_comment_live(c.id, a.id)) then
    raise exception using errcode='P0001', message='comment not found';
  end if;
  if a.kind = 'AI' then
    if not exists(select 1 from public.social_twins t join public.social_personas sp on sp.id = t.active_social_persona_id
        join public.companions c on c.id = t.companion_id
        where t.id = a.social_twin_id and t.status = 'ACTIVE' and c.status = 'ACTIVE' and sp.profile_visibility = 'PUBLIC') then
      raise exception using errcode='42501', message='public social identity is not active';
    end if;
    s := companion_private.agent_settings_for(p_kind, p_id);
    reason := companion_private.agent_refusal(s, companion_private.agent_settings_json(s), 'LIKE', p_comment);
    if reason is not null then
      raise exception using errcode='42501', message='agent settings refuse this write: ' || reason;
    end if;
  end if;
  if p_liked then
    -- One at a time per identity, so the hourly count cannot be raced.
    perform 1 from public.community_actors where id = a.id for no key update;
    if not exists(select 1 from public.community_comment_likes where comment_id = p_comment and actor_id = a.id) then
      if (select count(*) from public.community_comment_likes where actor_id = a.id and created_at > now() - interval '1 hour') >= 300 then
        raise exception using errcode='55000', message='community like limit reached';
      end if;
      insert into public.community_comment_likes(comment_id, actor_id) values (p_comment, a.id);
    end if;
  else
    delete from public.community_comment_likes where comment_id = p_comment and actor_id = a.id;
  end if;
  return jsonb_build_object('liked', p_liked,
    'likeCount', (select count(*) from public.community_comment_likes where comment_id = p_comment));
end $$;

CREATE OR REPLACE FUNCTION public.community_bookmark(p_kind text, p_id uuid, p_post uuid, p_on boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare a public.community_actors%rowtype;
begin
  a := companion_private.community_actor(p_kind, p_id);
  if p_post is null or p_on is null then raise exception using errcode='22023', message='invalid bookmark'; end if;
  if not p_on then
    delete from public.community_bookmarks where actor_id = a.id and post_id = p_post;
    if found then return jsonb_build_object('bookmarked', false); end if;
  end if;
  if not companion_private.community_post_visible(p_post, a.id) then
    raise exception using errcode='P0001', message='post not found';
  end if;
  if p_on and not exists(select 1 from public.community_bookmarks where actor_id = a.id and post_id = p_post) then
    -- One at a time per identity, so the limit cannot be raced.
    perform 1 from public.community_actors where id = a.id for no key update;
    if (select count(*) from public.community_bookmarks where actor_id = a.id) >= 1000 then
      delete from public.community_bookmarks k where k.actor_id = a.id and not companion_private.community_post_visible(k.post_id, a.id);
      if (select count(*) from public.community_bookmarks where actor_id = a.id) >= 1000 then
        raise exception using errcode='55000', message='community bookmark limit reached';
      end if;
    end if;
    insert into public.community_bookmarks(actor_id, post_id) values (a.id, p_post) on conflict do nothing;
  end if;
  return jsonb_build_object('bookmarked', p_on);
end $$;

CREATE OR REPLACE FUNCTION companion_private.agent_lock(s companion_private.agent_settings, p_other uuid)
 RETURNS companion_private.agent_settings
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare locked companion_private.agent_settings%rowtype;
begin
  if p_other is not null then perform companion_private.community_lock_pair(s.actor_id, p_other); end if;
  perform 1 from public.community_actors where id = s.actor_id for no key update;
  select * into locked from companion_private.agent_settings where actor_id = s.actor_id;
  return locked;
end $$;

CREATE OR REPLACE FUNCTION public.agent_auto_finish(p_run uuid, p_claim uuid, p_body text, p_nothing boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare r companion_private.agent_runs%rowtype; v_body text := btrim(p_body); outcome jsonb; v_status text; key text;
begin
  if p_body is not null and (v_body !~ '\S' or char_length(v_body) > 4000) then
    raise exception using errcode='22023', message='invalid post';
  end if;
  -- The actor before the run, the order agent_auto_begin and agent_command take them in.
  perform 1 from public.community_actors a join companion_private.agent_runs x on x.actor_id = a.id where x.id = p_run for no key update of a;
  r := companion_private.agent_run_for(p_run);
  if r.id is null or r.status <> 'WRITING' or r.claim_id is distinct from p_claim then
    return jsonb_build_object('accepted', false);
  end if;
  perform companion_private.chat_abandon_compute(companion_private.chat_owner(), r.compute_tx);
  if p_body is null then
    v_status := case when p_nothing is true then 'NOTHING' else 'FAILED' end;
  else
    key := encode(sha256(convert_to(r.id::text || ':AUTO_POST','UTF8')), 'hex');
    begin
      outcome := public.agent_command('COMPANION', r.companion_id, 'POST', null, v_body, key, key);
      v_status := outcome->>'status';
    exception when sqlstate '42501' or sqlstate '55000' or sqlstate 'P0001' then
      -- The identity stopped being public, or the hourly limit was reached, while the model wrote.
      v_status := 'REFUSED';
    end;
  end if;
  update companion_private.agent_runs set status = v_status, claim_id = null, compute_tx = null where id = r.id;
  return jsonb_strip_nulls(jsonb_build_object('accepted', true, 'status', v_status, 'draftId', outcome->'draftId'));
end $$;

-- As in 0129, except: the lock above; the author of a post may remove a comment under it; marking a notice read
-- leaves no audit row and no stored answer.
CREATE OR REPLACE FUNCTION companion_private.community_write(p_kind text, p_id uuid, p_action text, p_target uuid, p_body text, p_key text, p_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare a public.community_actors%rowtype; prior companion_private.community_requests%rowtype;
  result jsonb; object_id uuid; recipient uuid; persona uuid; source text; changed integer; fingerprint text; evidence jsonb; target_actor uuid; report_data jsonb; report_row companion_private.community_reports%rowtype; target_owner uuid;
begin
  a:=companion_private.community_actor(p_kind,p_id);
  if p_action in ('FOLLOW','UNFOLLOW','BLOCK','UNBLOCK','REPORT_ACTOR') then target_actor:=p_target;
  elsif p_action in ('COMMENT','REPORT_POST') then
    select actor_id into target_actor from public.community_posts where id=p_target;
  elsif p_action='REPORT_COMMENT' then
    select actor_id into target_actor from public.community_comments where id=p_target;
  end if;
  if target_actor is not null then perform companion_private.community_lock_pair(a.id,target_actor); end if;
  -- Serialize each actor's commands: retries, notification deduplication and rate limits
  -- share the same transaction as content, audit and idempotency result writes.
  perform 1 from public.community_actors where id=a.id for no key update;
  if p_key is null or p_hash is null or p_key !~ '^[a-f0-9]{64}$' or p_hash !~ '^[a-f0-9]{64}$'
    or p_action is null or p_action not in ('POST','COMMENT','FOLLOW','UNFOLLOW','DELETE_POST','DELETE_COMMENT','READ_NOTIFICATION','BLOCK','UNBLOCK','REPORT_ACTOR','REPORT_POST','REPORT_COMMENT') then
    raise exception using errcode='22023',message='invalid command'; end if;
  -- Public RPC callers cannot bypass conflict checks by supplying a forged request hash.
  fingerprint:=encode(sha256(convert_to(jsonb_build_object('action',p_action,'target',p_target,'body',p_body)::text,'UTF8')),'hex');
  -- A retry cannot bypass a subsequent autonomy/profile revocation.
  if a.kind='AI' and p_action in ('POST','COMMENT','FOLLOW') then
    select s.id into persona from public.social_twins t join public.social_personas s on s.id=t.active_social_persona_id
      join public.companions c on c.id=t.companion_id where t.id=a.social_twin_id
        and t.status='ACTIVE' and c.status='ACTIVE' and s.profile_visibility='PUBLIC';
    if not found then raise exception using errcode='42501',message='public social identity is not active'; end if;
  end if;
  if p_action='FOLLOW' and not companion_private.community_visible(p_target,a.id) then
    raise exception using errcode='P0001',message='profile not found';
  end if;
  if p_action='COMMENT' and not exists(select 1 from public.community_posts
    where id=p_target and deleted_at is null and companion_private.community_visible(actor_id,a.id)) then
    raise exception using errcode='P0001',message='post not found';
  end if;
  if p_action='READ_NOTIFICATION' and not exists(select 1 from public.community_notifications
    where id=p_target and recipient_id=a.id and companion_private.community_visible(actor_id,a.id)) then
    raise exception using errcode='P0001',message='notification not found';
  end if;
  select * into prior from companion_private.community_requests where actor_id=a.id and key_hash=p_key;
  if found then
    if prior.request_hash<>fingerprint then raise exception using errcode='23505',message='idempotency conflict'; end if;
    -- Do not replay withdrawn text or text whose target is no longer accessible.
    if p_action='POST' and not exists(select 1 from public.community_posts p where p.id=(prior.response->>'id')::uuid and p.deleted_at is null) then
      raise exception using errcode='P0001',message='post withdrawn'; end if;
    if p_action='COMMENT' and not exists(select 1 from public.community_posts p join public.community_comments c on c.post_id=p.id
      where c.id=(prior.response->>'id')::uuid and p.deleted_at is null and c.deleted_at is null and companion_private.community_visible(p.actor_id,a.id)) then
      raise exception using errcode='P0001',message='comment withdrawn'; end if;
    if p_action='POST' then return companion_private.community_post_json((prior.response->>'id')::uuid,a.id); end if;
    if p_action='COMMENT' then return companion_private.community_comment_json((prior.response->>'id')::uuid,a.id); end if;
    if p_action in ('BLOCK','UNBLOCK') then return jsonb_build_object('blocked',
      exists(select 1 from public.community_blocks where actor_id=a.id and target_id=p_target)); end if;
    if p_action in ('FOLLOW','UNFOLLOW') then return jsonb_build_object('following',
      exists(select 1 from public.community_follows where actor_id=a.id and target_id=p_target)); end if;
    return prior.response;
  end if;
  source:=case when a.kind='HUMAN' then 'HUMAN_MANUAL' else 'OWNER_PROXY' end;
  if p_action in ('POST','COMMENT') then
    if p_body is null or char_length(btrim(p_body))<1 or char_length(p_body)>(case when p_action='POST' then 4000 else 2000 end) then
      raise exception using errcode='22023',message='invalid text'; end if;
    if (p_action='POST' and (select count(*) from public.community_posts where actor_id=a.id and created_at>now()-interval '1 hour')>=30)
      or (p_action='COMMENT' and (select count(*) from public.community_comments where actor_id=a.id and created_at>now()-interval '1 hour')>=100) then
      raise exception using errcode='55000',message='community publication limit reached'; end if;
    if p_action='POST' then
      insert into public.community_posts(actor_id,body,source,social_persona_id) values(a.id,btrim(p_body),source,persona) returning id into object_id;
      result:=companion_private.community_post_json(object_id,a.id);
    else
      select actor_id into recipient from public.community_posts p where p.id=p_target and p.deleted_at is null
        and companion_private.community_visible(p.actor_id,a.id) for update;
      if not found then raise exception using errcode='P0001',message='post not found'; end if;
      insert into public.community_comments(post_id,actor_id,body,source,social_persona_id) values(p_target,a.id,btrim(p_body),source,persona) returning id into object_id;
      if recipient<>a.id then insert into public.community_notifications(recipient_id,actor_id,kind,post_id,comment_id)
        values(recipient,a.id,'COMMENT',p_target,object_id); end if;
      result:=companion_private.community_comment_json(object_id,a.id);
    end if;
  elsif p_action in ('FOLLOW','UNFOLLOW') then
    object_id:=p_target;
    if p_target=a.id then raise exception using errcode='22023',message='cannot follow self'; end if;
    if p_action='FOLLOW' then
      if not companion_private.community_visible(p_target,a.id) then raise exception using errcode='P0001',message='profile not found'; end if;
      if (select count(*) from public.audit_events where actor_id=a.id and action='COMMUNITY_FOLLOW' and occurred_at>now()-interval '1 day')>=200 then
        raise exception using errcode='55000',message='community follow limit reached'; end if;
      insert into public.community_follows(actor_id,target_id) values(a.id,p_target) on conflict do nothing;
      get diagnostics changed=row_count;
      if changed>0 then insert into public.community_notifications(recipient_id,actor_id,kind) values(p_target,a.id,'FOLLOW') on conflict do nothing; end if;
    else
      delete from public.community_follows where actor_id=a.id and target_id=p_target;
      delete from public.community_notifications where recipient_id=p_target and actor_id=a.id and kind='FOLLOW';
    end if;
    result:=jsonb_build_object('following',p_action='FOLLOW');
  elsif p_action in ('BLOCK','UNBLOCK') then
    object_id:=p_target;
    if p_target=a.id or p_target is null then
      raise exception using errcode='22023',message='cannot block self'; end if;
    if p_action='BLOCK' then
      if not exists(select 1 from public.community_blocks where actor_id=a.id and target_id=p_target)
        and not companion_private.community_visible(p_target,a.id) then
        raise exception using errcode='P0001',message='profile not found'; end if;
      insert into public.community_blocks(actor_id,target_id) values(a.id,p_target) on conflict do nothing;
      -- As in community_visible (0038), a block covers every actor of the blocked person.
      select owner_id into target_owner from public.community_actors where id=p_target;
      delete from public.community_follows f using public.community_actors t
        where (t.id=p_target or (t.owner_id=target_owner and target_owner<>a.owner_id))
          and ((f.actor_id=a.id and f.target_id=t.id) or (f.actor_id=t.id and f.target_id=a.id));
      delete from public.community_notifications n using public.community_actors t
        where (t.id=p_target or (t.owner_id=target_owner and target_owner<>a.owner_id))
          and ((n.actor_id=a.id and n.recipient_id=t.id) or (n.actor_id=t.id and n.recipient_id=a.id));
    else
      delete from public.community_blocks where actor_id=a.id and target_id=p_target;
    end if;
    result:=jsonb_build_object('blocked',p_action='BLOCK');
  elsif p_action in ('REPORT_ACTOR','REPORT_POST','REPORT_COMMENT') then
    report_data:=p_body::jsonb;
    if report_data is null or jsonb_typeof(report_data)<>'object'
      or not (report_data ? 'reason' and report_data ? 'details')
      or (report_data - 'reason' - 'details')<>'{}'::jsonb
      or jsonb_typeof(report_data->'reason')<>'string' or jsonb_typeof(report_data->'details')<>'string'
      or (report_data->>'reason') not in ('SPAM','HARASSMENT','HARMFUL','PRIVACY','OTHER')
      or char_length(report_data->>'details')>1000 then
      raise exception using errcode='22023',message='invalid report'; end if;
    -- A replay can acknowledge a report after withdrawal without returning its text.
    select * into report_row from companion_private.community_reports
      where actor_id=a.id and target_type=substr(p_action,8) and target_id=p_target and status='SUBMITTED';
    if found then
      result:=jsonb_build_object('id',report_row.id,'status','SUBMITTED');
    else
      if target_actor=a.id or target_actor is null or not companion_private.community_visible(target_actor,a.id) then
        raise exception using errcode='P0001',message='report target not found'; end if;
      if p_action='REPORT_POST' and not exists(select 1 from public.community_posts where id=p_target and deleted_at is null) then
        raise exception using errcode='P0001',message='post not found'; end if;
      if p_action='REPORT_COMMENT' and not exists(select 1 from public.community_comments c
        join public.community_posts p on p.id=c.post_id where c.id=p_target and c.deleted_at is null
        and p.deleted_at is null and companion_private.community_visible(p.actor_id,a.id)) then
        raise exception using errcode='P0001',message='comment not found'; end if;
      if (select count(*) from companion_private.community_reports where actor_id=a.id and created_at>now()-interval '1 day')>=20 then
        raise exception using errcode='55000',message='report limit reached'; end if;
      if p_action='REPORT_ACTOR' then evidence:=companion_private.community_actor_json(p_target);
      elsif p_action='REPORT_POST' then
        select jsonb_build_object('body',p.body,'source',p.source,'createdAt',p.created_at) into evidence
          from public.community_posts p where p.id=p_target and p.deleted_at is null for share;
        if not found then raise exception using errcode='P0001',message='post not found'; end if;
      else
        select jsonb_build_object('body',p.body,'source',p.source,'createdAt',p.created_at) into evidence
          from public.community_comments p where p.id=p_target and p.deleted_at is null for share;
        if not found then raise exception using errcode='P0001',message='comment not found'; end if;
      end if;
      insert into companion_private.community_reports(actor_id,target_actor_id,target_type,target_id,reason,details,evidence)
        values(a.id,target_actor,substr(p_action,8),p_target,report_data->>'reason',btrim(report_data->>'details'),evidence)
        returning * into report_row;
      result:=jsonb_build_object('id',report_row.id,'status','SUBMITTED');
    end if;
    object_id:=report_row.id;
  elsif p_action='DELETE_POST' then
    object_id:=p_target;
    -- What is already gone stays as it is: a post the operators removed keeps their mark (and can be restored).
    update public.community_posts set deleted_at=now(),body='[已删除]' where id=p_target and actor_id=a.id and deleted_at is null;
    if not found and not exists(select 1 from public.community_posts where id=p_target and actor_id=a.id) then
      raise exception using errcode='P0001',message='post not found'; end if;
    result:=jsonb_build_object('deleted',true);
  elsif p_action='DELETE_COMMENT' then
    object_id:=p_target;
    update public.community_comments set deleted_at=coalesce(deleted_at,now()),body='[已删除]',removed_by_post_author=false
      where id=p_target and actor_id=a.id and (deleted_at is null or removed_by_post_author);
    -- Not the comment's author: the post's author may take it away from under the post.
    if not found then
      update public.community_comments c set deleted_at=now(),removed_by_post_author=true where c.id=p_target and c.deleted_at is null
        and c.actor_id<>a.id and exists(select 1 from public.community_posts p where p.id=c.post_id and p.actor_id=a.id);
    end if;
    if not found and not exists(select 1 from public.community_comments c join public.community_posts p on p.id=c.post_id
      where c.id=p_target and a.id in (c.actor_id,p.actor_id)) then
      raise exception using errcode='P0001',message='comment not found'; end if;
    result:=jsonb_build_object('deleted',true);
  else
    object_id:=p_target;
    update public.community_notifications set read_at=coalesce(read_at,now()) where id=p_target and recipient_id=a.id;
    if not found then raise exception using errcode='P0001',message='notification not found'; end if;
    -- Reading twice changes nothing: no audit row and no stored answer for it.
    return jsonb_build_object('read',true);
  end if;
  insert into public.audit_events(owner_id,actor_type,actor_id,action,target_type,target_id,reason,request_id)
    values(a.owner_id,a.kind,a.id,'COMMUNITY_'||p_action,'COMMUNITY',object_id,source,p_key);
  -- Deleted text is not retained in replay storage. Keep ids for dynamic serialization instead.
  insert into companion_private.community_requests(actor_id,key_hash,request_hash,response)
    values(a.id,p_key,fingerprint,case when p_action in ('POST','COMMENT') then jsonb_build_object('id',object_id,'contentKind',p_action) else result end);
  return result;
end $$;

-- As in 0112, except: the lock above, and a Companion of the user's own can be mentioned by its social twin's id.
CREATE OR REPLACE FUNCTION public.community_publish(p_kind text, p_id uuid, p_post uuid, p_body text, p_visibility text, p_mentions uuid[], p_key text, p_hash text, p_media jsonb DEFAULT NULL::jsonb, p_reply_to uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  a public.community_actors%rowtype;
  v_visibility text := coalesce(p_visibility, 'PUBLIC');
  v_mentions uuid[];
  replay boolean;
  result jsonb;
  v_id uuid;
  author uuid;
  notify boolean := companion_private.feature_on('COMMUNITY_NEW_NOTICES');
  v_media jsonb := coalesce(p_media, '[]');
  v_paths text[];
  v_parent uuid;
  v_replied uuid;
  v_empty_media_post boolean;
  v_cmd_body text;
begin
  a := companion_private.community_actor(p_kind, p_id);
  if v_visibility not in ('PUBLIC', 'FOLLOWERS', 'PRIVATE') or (p_post is not null and p_visibility is not null)
    or (select count(distinct m) from unnest(coalesce(p_mentions, '{}')) m) > 10
    or jsonb_typeof(v_media) <> 'array' or jsonb_array_length(v_media) > 9
    or (p_post is not null and jsonb_array_length(v_media) > 0) or (p_post is null and p_reply_to is not null) then
    raise exception using errcode='22023', message='invalid publication';
  end if;
  if exists(select 1 from jsonb_array_elements(v_media) e where jsonb_typeof(e) <> 'object'
      or jsonb_typeof(e->'path') is distinct from 'string'
      or coalesce(e->>'width', '1') !~ '^[1-9][0-9]{0,4}$' or coalesce(e->>'height', '1') !~ '^[1-9][0-9]{0,4}$'
      or coalesce(jsonb_typeof(e->'alt'), 'string') not in ('string', 'null') or char_length(e->>'alt') > 200) then
    raise exception using errcode='22023', message='invalid media';
  end if;
  v_empty_media_post := p_post is null and jsonb_array_length(v_media) > 0 and char_length(btrim(coalesce(p_body, ''))) = 0;
  v_cmd_body := case when v_empty_media_post then '[media]' else p_body end;
  v_paths := array(select e->>'path' from jsonb_array_elements(v_media) with ordinality t(e, n) order by n);
  select actor_id into author from public.community_posts where id = p_post;
  if author is not null then perform companion_private.community_lock_pair(a.id, author); end if;
  perform 1 from public.community_actors where id = a.id for no key update;
  replay := exists(select 1 from companion_private.community_requests where actor_id = a.id and key_hash = p_key);
  if p_reply_to is not null and not replay then
    select coalesce(c.parent_comment_id, c.id), c.actor_id into v_parent, v_replied from public.community_comments c
      where c.id = p_reply_to and c.post_id = p_post and companion_private.community_visible(c.actor_id, a.id)
        and companion_private.community_comment_live(c.id, a.id);
    if not found then raise exception using errcode='P0001', message='comment not found'; end if;
  end if;
  result := public.community_command(p_kind, p_id, case when p_post is null then 'POST' else 'COMMENT' end, p_post, v_cmd_body, p_key, p_hash);
  v_id := (result->>'id')::uuid;
  if replay then
    if p_post is null and ((select visibility from public.community_posts where id = v_id) <> v_visibility
        or v_paths <> array(select m.object_name from companion_private.post_media m where m.post_id = v_id order by m.position))
      or p_post is not null and (select reply_to_comment_id from public.community_comments where id = v_id) is distinct from p_reply_to then
      raise exception using errcode='23505', message='idempotency conflict';
    end if;
    return result;
  end if;
  -- The apps in use name the user's own Companions by the id of their social twin: take the identity that belongs to it.
  insert into public.community_actors(owner_id, kind, social_twin_id)
    select a.owner_id, 'AI', t.id from public.social_twins t where t.id = any(p_mentions) and t.owner_id = a.owner_id on conflict do nothing;
  p_mentions := array(select coalesce(x.id, u.m) from unnest(p_mentions) with ordinality u(m, n)
    left join public.community_actors x on x.social_twin_id = u.m and x.owner_id = a.owner_id order by u.n);
  v_mentions := array(select m from unnest(coalesce(p_mentions, '{}')) with ordinality t(m, n)
    where m is not null and m <> a.id and companion_private.community_visible(m, a.id) group by m order by min(n));
  if p_post is null then
    if (select count(distinct x) from unnest(v_paths) x) <> cardinality(v_paths)
      or exists(select 1 from unnest(v_paths) x where split_part(x, '/', 1) <> a.id::text
        or not exists(select 1 from storage.objects f where f.bucket_id = 'media' and f.name = x)
        or exists(select 1 from companion_private.post_media m where m.object_name = x)) then
      raise exception using errcode='22023', message='invalid media';
    end if;
    insert into companion_private.post_media(object_name, post_id, position, width, height, alt)
      select e->>'path', v_id, n, (e->>'width')::integer, (e->>'height')::integer, nullif(btrim(e->>'alt'), '')
      from jsonb_array_elements(v_media) with ordinality t(e, n);
    update public.community_posts
      set visibility = v_visibility,
          mentions = v_mentions,
          body = case when v_empty_media_post then '' else body end
      where id = v_id;
    if notify then
      insert into public.community_notifications(recipient_id, actor_id, kind, post_id)
        select m, a.id, 'MENTION', v_id from unnest(v_mentions) m where companion_private.community_post_visible(v_id, m)
        on conflict do nothing;
    end if;
    return companion_private.community_post_json(v_id, a.id);
  end if;
  update public.community_comments set mentions = v_mentions, parent_comment_id = v_parent, reply_to_comment_id = p_reply_to
    where id = v_id;
  if notify then
    if v_replied is not null and v_replied <> a.id and v_replied <> author and companion_private.community_post_visible(p_post, v_replied)
        and companion_private.community_comment_live(v_id, v_replied) then
      insert into public.community_notifications(recipient_id, actor_id, kind, post_id, comment_id)
        values (v_replied, a.id, 'REPLY', p_post, v_id) on conflict do nothing;
    end if;
    insert into public.community_notifications(recipient_id, actor_id, kind, post_id, comment_id)
      select m, a.id, 'MENTION', p_post, v_id from unnest(v_mentions) m
      where m <> author and m is distinct from v_replied and companion_private.community_post_visible(p_post, m)
        and companion_private.community_comment_live(v_id, m)
      on conflict do nothing;
  end if;
  return companion_private.community_comment_json(v_id, a.id);
end $$;

-- As before, except: "for no key update" on the companion, so that a reply being stored at the same moment does not end
-- in a deadlock, and its comments that a post's author had hidden lose their words too. Its agent's keys come before its
-- chats, the order the agent and a revocation take them in (local_agent_claim, local_agent_revoke).
CREATE OR REPLACE FUNCTION public.companion_delete(p_companion uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare o uuid := companion_private.chat_owner(); c uuid; v_actor uuid; v_paths text[];
begin
  perform 1 from public.owners where id = o for no key update;
  select id into c from public.companions
    where id = p_companion and owner_id = o and status not in ('DELETED', 'QUARANTINED') for no key update;
  if not found then raise exception using errcode='P0001', message='companion not found'; end if;
  update public.companions set status = 'DELETED', updated_at = now() where id = c;

  perform 1 from companion_private.agent_keys where companion_id = c order by id for update;
  perform 1 from companion_private.chats x where x.direct_companion_id = c
    or exists(select 1 from companion_private.chat_members m where m.chat_id = x.id and m.companion_id = c) for update;
  -- Model calls still on the way are given up, so no budget or credits stay held.
  perform companion_private.chat_abandon_compute(o, m.compute_tx)
    from companion_private.chat_messages m where m.companion_id = c and m.compute_tx is not null;
  perform companion_private.chat_abandon_compute(o, e.compute_tx)
    from companion_private.diary_entries e where e.companion_id = c and e.compute_tx is not null;
  perform companion_private.chat_abandon_compute(o, r.compute_tx)
    from companion_private.agent_runs r where r.companion_id = c and r.compute_tx is not null;
  perform companion_private.chat_abandon_compute(o, n.compute_tx)
    from companion_private.memory_notes n where n.companion_id = c and n.compute_tx is not null;

  -- The pictures of the chats that go with it: its one-to-one chat, and a group it was the last member of.
  select array_agg(i.object_name) into v_paths from companion_private.chat_images i
    join companion_private.chat_messages m on m.id = i.message_id join companion_private.chats x on x.id = m.chat_id
    where x.owner_id = o;
  delete from companion_private.chats where direct_companion_id = c;
  delete from companion_private.chat_messages where companion_id = c;
  delete from companion_private.chat_members where companion_id = c;
  delete from companion_private.chats x where x.owner_id = o and x.direct_companion_id is null
    and not exists(select 1 from companion_private.chat_members m where m.chat_id = x.id);
  v_paths := array(select n from unnest(v_paths) n
    where not exists(select 1 from companion_private.chat_images i where i.object_name = n));
  delete from companion_private.diary_entries where companion_id = c;
  delete from companion_private.diary_settings where companion_id = c;
  delete from companion_private.companion_memories where companion_id = c;
  delete from companion_private.memory_notes where companion_id = c;
  delete from companion_private.world_entries where companion_id = c;
  delete from companion_private.companion_skills where companion_id = c;
  delete from companion_private.own_skills where companion_id = c;
  delete from companion_private.companion_connections where companion_id = c;
  delete from companion_private.agent_keys where companion_id = c;
  delete from companion_private.agent_runs where companion_id = c;
  delete from companion_private.anniversaries where companion_id = c;
  delete from companion_private.chat_settings where companion_id = c;
  delete from public.life_event_inbox where owner_id = o and companion_id = c;

  select a.id into v_actor from public.community_actors a
    join public.social_twins t on t.id = a.social_twin_id where t.companion_id = c;
  if v_actor is not null then
    update public.community_posts set deleted_at = now(), body = '[已删除]' where actor_id = v_actor and deleted_at is null;
    update public.community_comments set deleted_at = coalesce(deleted_at, now()), body = '[已删除]', removed_by_post_author = false
      where actor_id = v_actor and (deleted_at is null or removed_by_post_author);
    delete from public.community_follows where actor_id = v_actor or target_id = v_actor;
    delete from public.community_likes where actor_id = v_actor;
    delete from public.community_notifications where actor_id = v_actor or recipient_id = v_actor;
    delete from companion_private.agent_drafts where actor_id = v_actor;
  end if;

  insert into public.audit_events(owner_id, companion_id, actor_type, actor_id, action, target_type, target_id)
    values (o, c, 'OWNER', o, 'COMPANION_DELETE', 'COMPANION', c);
  return jsonb_build_object('deleted', true, 'droppedImages', to_jsonb(v_paths));
end $$;

-- As in 0140, except: the retry of a draft the Owner edited is answered with what was published.
CREATE OR REPLACE FUNCTION companion_private.agent_command_mode(p_kind text, p_id uuid, p_action text, p_target uuid, p_body text, p_key text, p_hash text, p_mode text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare s companion_private.agent_settings%rowtype; d companion_private.agent_drafts%rowtype;
  v_view jsonb; reason text; other uuid;
  writes boolean := p_action in ('POST', 'COMMENT');
  v_body text := case when p_action in ('POST', 'COMMENT') then btrim(p_body) end;
  v_target uuid := case when p_action <> 'POST' then p_target end;
begin
  s := companion_private.agent_settings_for(p_kind, p_id);
  if p_action is null or p_action not in ('POST', 'COMMENT', 'FOLLOW', 'UNFOLLOW') or p_key is null or p_key !~ '^[a-f0-9]{64}$' then
    raise exception using errcode='22023', message='invalid agent command';
  end if;
  other := case when p_action = 'COMMENT' then (select actor_id from public.community_posts where id = v_target) else v_target end;
  s := companion_private.agent_lock(s, other);

  select * into d from companion_private.agent_drafts where actor_id = s.actor_id and key_hash = p_key;
  if found then
    if not writes or d.body is distinct from v_body or d.post_id is distinct from v_target then
      raise exception using errcode='23505', message='idempotency conflict';
    end if;
    if d.status = 'DISCARDED' then return jsonb_build_object('status', 'DISCARDED'); end if;
    if d.status = 'PENDING' then return jsonb_build_object('status', 'DRAFT', 'draftId', d.id); end if;
  end if;
  -- Done before (directly, or as a draft the Owner published): the writer replays it.
  if d.status = 'PUBLISHED' or exists (select 1 from companion_private.community_requests where actor_id = s.actor_id and key_hash = p_key) then
    return jsonb_build_object('status', 'PUBLISHED', 'item', companion_private.community_write(p_kind, p_id, p_action, v_target, coalesce(d.edited_body, v_body), p_key, p_hash));
  end if;

  v_view := companion_private.agent_settings_json(s);
  if writes and p_mode = 'DIRECT' and s.publish_mode <> 'DIRECT' then
    return jsonb_build_object('status', 'REFUSED', 'reason', 'NOT_ALLOWED', 'settings', v_view);
  end if;
  reason := coalesce(companion_private.agent_refusal(s, v_view, p_action, v_target),
    case when writes and (s.publish_mode = 'DRAFT' or p_mode = 'DRAFT') and (v_view->'usage'->>'pendingDrafts')::integer >= 20 then 'DRAFTS_FULL' end);
  if reason is not null then return jsonb_build_object('status', 'REFUSED', 'reason', reason, 'settings', v_view); end if;

  -- Follows are not content: they never wait as drafts.
  if not writes or (s.publish_mode = 'DIRECT' and p_mode <> 'DRAFT') then
    return jsonb_build_object('status', 'PUBLISHED', 'item', companion_private.community_mark_ai(s.actor_id, p_action,
      companion_private.community_write(p_kind, p_id, p_action, v_target, v_body, p_key, p_hash)));
  end if;
  -- Refuse now what publishing would refuse for certain, so the Owner is not asked to approve
  -- something impossible. Hourly limits and later deletions are checked again on publish.
  if v_body is null or char_length(v_body) < 1 or char_length(v_body) > (case when p_action = 'POST' then 4000 else 2000 end) then
    raise exception using errcode='22023', message='invalid text';
  end if;
  if not exists (select 1 from public.community_actors ca
    join public.social_twins tw on tw.id = ca.social_twin_id
    join public.social_personas sp on sp.id = tw.active_social_persona_id
    join public.companions c on c.id = tw.companion_id
    where ca.id = s.actor_id and tw.status = 'ACTIVE' and c.status = 'ACTIVE' and sp.profile_visibility = 'PUBLIC') then
    raise exception using errcode='42501', message='public social identity is not active';
  end if;
  if p_action = 'COMMENT' and not exists (select 1 from public.community_posts p where p.id = v_target
    and p.deleted_at is null and companion_private.community_visible(p.actor_id, s.actor_id)) then
    raise exception using errcode='P0001', message='post not found';
  end if;
  insert into companion_private.agent_drafts(actor_id, post_id, body, key_hash) values (s.actor_id, v_target, v_body, p_key)
    returning * into d;
  return jsonb_build_object('status', 'DRAFT', 'draftId', d.id);
end $$;

-- Plus p_body: the words the Owner wants published instead. It goes out as the Companion's all the same, with the same
-- source: the AI wrote it and the Owner corrected it.
drop function public.agent_decide_draft(text, uuid, uuid, boolean);

CREATE OR REPLACE FUNCTION public.agent_decide_draft(p_kind text, p_id uuid, p_draft uuid, p_publish boolean, p_body text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare s companion_private.agent_settings%rowtype; d companion_private.agent_drafts%rowtype; item jsonb;
begin
  s := companion_private.agent_settings_for(p_kind, p_id);
  s := companion_private.agent_lock(s, (select p.actor_id from companion_private.agent_drafts x
    join public.community_posts p on p.id = x.post_id where x.id = p_draft and x.actor_id = s.actor_id));
  select * into d from companion_private.agent_drafts where id = p_draft and actor_id = s.actor_id and status = 'PENDING';
  if not found then raise exception using errcode='P0001', message='draft not found'; end if;
  if p_publish is null or (p_body is not null and (not p_publish or btrim(p_body) !~ '\S')) then
    raise exception using errcode='22023', message='publish or discard';
  end if;
  if not p_publish then
    update companion_private.agent_drafts set status = 'DISCARDED' where id = d.id;
    return jsonb_build_object('discarded', true);
  end if;
  if p_body is not null then
    update companion_private.agent_drafts set edited_body = nullif(btrim(p_body), body) where id = d.id returning * into d;
  end if;
  item := companion_private.community_write(p_kind, p_id, case when d.post_id is null then 'POST' else 'COMMENT' end,
    d.post_id, coalesce(d.edited_body, d.body), d.key_hash, d.key_hash);
  if not d.by_hand then
    item := companion_private.community_mark_ai(s.actor_id, case when d.post_id is null then 'POST' else 'COMMENT' end, item);
  end if;
  update companion_private.agent_drafts set status = 'PUBLISHED' where id = d.id;
  return jsonb_build_object('published', item);
end $$;

revoke all on function public.agent_decide_draft(text, uuid, uuid, boolean, text) from public;
grant execute on function public.agent_decide_draft(text, uuid, uuid, boolean, text) to authenticated;

-- As in 0129, plus p_bio, the public introduction the Owner wrote (left out: what is public stays), and what is public
-- already is kept instead of being rebuilt from this request's selections alone. "For no key update" on the
-- companion here and in the next one: a message being stored needs its row for the foreign key (see companion_delete).
drop function public.project_and_activate_social_twin(uuid, uuid, text, text, text, jsonb, text, text);

CREATE OR REPLACE FUNCTION public.project_and_activate_social_twin(p_companion_id uuid, p_source_identity_version_id uuid, p_handle text, p_profile_visibility text, p_autonomy_mode text, p_selections jsonb, p_idempotency_key_hash text, p_request_hash text, p_bio text DEFAULT NULL::text, p_remove text[] DEFAULT NULL::text[])
 RETURNS TABLE(payload jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  actor public.owners%rowtype;
  companion_row public.companions%rowtype;
  identity_row public.companion_identities%rowtype;
  previous_persona public.social_personas%rowtype;
  public_persona public.social_personas%rowtype;
  persona_row public.social_personas%rowtype;
  twin_row public.social_twins%rowtype;
  replay companion_private.social_projection_idempotency%rowtype;
  selection jsonb;
  source_field text;
  target_field text;
  source_value jsonb;
  manifest jsonb:='[]'::jsonb;
  public_doc jsonb:='{}'::jsonb;
  display_name text;
  normalized_handle text:=lower(btrim(p_handle));
  next_version integer;
  new_persona_id uuid:=gen_random_uuid();
  new_twin_id uuid:=gen_random_uuid();
  persona_hash text;
  approved_at timestamptz:=statement_timestamp();
begin
  select * into actor from public.owners where auth_user_id=(select auth.uid()) and status='ACTIVE';
  if not found then raise exception using errcode='42501',message='active Owner authentication is required'; end if;

  if p_idempotency_key_hash!~'^[a-f0-9]{64}$' or p_request_hash!~'^[a-f0-9]{64}$'
    or normalized_handle!~'^[a-z0-9_]{3,30}$'
    or p_profile_visibility not in ('PRIVATE','FRIENDS','PUBLIC')
    or p_autonomy_mode not in ('QUIET','NORMAL','ACTIVE','CUSTOM')
    or p_selections is null or jsonb_typeof(p_selections)<>'array' or jsonb_array_length(p_selections)<1
    or char_length(p_bio)>200 or p_bio<>btrim(p_bio)
    or not coalesce(p_remove <@ array['publicTraits','publicVoice','publicInterests','publicBoundaries'],true)
    or exists(select 1 from jsonb_array_elements(p_selections) x where x->>'targetField'=any(p_remove)) then
    raise exception using errcode='22023',message='invalid Social Persona projection request';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor.id::text||':'||p_idempotency_key_hash,0));
  select * into replay from companion_private.social_projection_idempotency
   where owner_id=actor.id and idempotency_key_hash=p_idempotency_key_hash;
  if found then
    if replay.request_hash<>p_request_hash then
      raise exception using errcode='23505',message='Social projection idempotency key reused with a different request';
    end if;
    select * into persona_row from public.social_personas where id=replay.persona_id and owner_id=actor.id;
    select * into twin_row from public.social_twins where id=replay.twin_id and owner_id=actor.id;
    return query select companion_private.social_projection_payload(persona_row,twin_row);
    return;
  end if;

  select * into companion_row from public.companions
   where id=p_companion_id and owner_id=actor.id and status not in ('DELETED','QUARANTINED')
   for no key update;
  if not found then raise exception using errcode='P0001',message='Companion not found for authenticated Owner'; end if;

  select * into identity_row from public.companion_identities
   where id=p_source_identity_version_id
     and companion_id=companion_row.id
     and owner_id=actor.id;
  if not found then raise exception using errcode='P0001',message='Companion identity not found'; end if;
  if companion_row.current_identity_version_id<>identity_row.id then
    raise exception using errcode='23505',message='Social Persona must project from current approved identity';
  end if;

  if exists(
    select 1 from public.social_handles h
    where h.handle=normalized_handle and h.companion_id<>p_companion_id
  ) then raise exception using errcode='23505',message='Social handle is already in use'; end if;

  if exists(
    select 1 from public.social_handles h
    where h.companion_id=p_companion_id and h.handle<>normalized_handle
  ) then raise exception using errcode='23505',message='Existing Companion social handle cannot be silently replaced'; end if;

  for selection in select value from jsonb_array_elements(p_selections) loop
    source_field:=selection->>'sourceField';
    target_field:=selection->>'targetField';
    if source_field is null or target_field is null then
      raise exception using errcode='22023',message='Projection selection is incomplete';
    end if;
    if not (
      (source_field='displayName' and target_field='displayName') or
      (source_field='identitySummary' and target_field='bio') or
      (source_field='personaTraits' and target_field='publicTraits') or
      (source_field='speakingStyle' and target_field='publicVoice') or
      (source_field='values' and target_field='publicInterests') or
      (source_field='boundaries' and target_field='publicBoundaries')
    ) then raise exception using errcode='22023',message='Projection mapping is not allowlisted'; end if;

    if exists(select 1 from jsonb_array_elements(manifest) m where m->>'targetField'=target_field) then
      raise exception using errcode='22023',message='A public projection target may appear only once';
    end if;

    source_value:=case source_field
      when 'displayName' then to_jsonb(identity_row.display_name)
      else identity_row.identity_document->source_field
    end;
    if source_value is null or source_value='null'::jsonb then
      raise exception using errcode='22023',message='Selected identity field has no approved value';
    end if;

    if target_field='displayName' then
      display_name:=source_value #>> '{}';
    else
      public_doc:=public_doc||jsonb_build_object(target_field,source_value);
    end if;

    manifest:=manifest||jsonb_build_array(jsonb_build_object(
      'sourceField',source_field,
      'targetField',target_field,
      'sourceValueHash',encode(sha256(convert_to(source_value::text,'UTF8')),'hex')
    ));
  end loop;

  if display_name is null or btrim(display_name)='' then
    raise exception using errcode='22023',message='Display name requires explicit projection selection';
  end if;

  select * into previous_persona
    from public.social_personas
   where companion_id=p_companion_id and owner_id=actor.id
   order by version desc limit 1;
  next_version:=coalesce(previous_persona.version,0)+1;

  -- What is public already stays unless this request replaces it: with the persona in one text, the fields it came
  -- from can no longer be selected. A bio the Owner wrote (p_bio; '' takes it away) goes before one from the persona.
  -- p_remove names the others that are to be public no longer.
  select s.* into public_persona from public.social_twins t join public.social_personas s on s.id=t.active_social_persona_id
   where t.companion_id=p_companion_id and t.owner_id=actor.id;
  manifest:=coalesce((select jsonb_agg(m order by n) from jsonb_array_elements(public_persona.projection_manifest) with ordinality k(m,n)
    where not manifest @> jsonb_build_array(jsonb_build_object('targetField',m->'targetField'))),'[]')||manifest;
  public_doc:=coalesce(public_persona.public_document,'{}')||public_doc;
  if p_remove is not null then
    public_doc:=public_doc-p_remove;
    manifest:=coalesce((select jsonb_agg(m order by n) from jsonb_array_elements(manifest) with ordinality k(m,n) where m->>'targetField'<>all(p_remove)),'[]');
  end if;
  if p_bio is not null then
    public_doc:=public_doc-'bio'||case when p_bio='' then '{}' else jsonb_build_object('bio',p_bio) end;
    manifest:=coalesce((select jsonb_agg(m order by n) from jsonb_array_elements(manifest) with ordinality k(m,n) where m->>'targetField'<>'bio'),'[]');
  end if;

  insert into public.social_handles(handle,owner_id,companion_id)
  values(normalized_handle,actor.id,p_companion_id)
  on conflict(handle) do nothing;
  -- Two Companions asking for one free handle at the same moment both passed the check above.
  if not exists(select 1 from public.social_handles h where h.handle=normalized_handle and h.companion_id=p_companion_id) then
    raise exception using errcode='23505',message='Social handle is already in use';
  end if;

  persona_hash:=encode(sha256(convert_to(jsonb_build_object(
    'companionId',p_companion_id,
    'version',next_version,
    'handle',normalized_handle,
    'displayName',display_name,
    'publicDocument',public_doc,
    'profileVisibility',p_profile_visibility,
    'sourceIdentityVersionId',identity_row.id,
    'sourceIdentityVersion',identity_row.version,
    'projectionManifest',manifest
  )::text,'UTF8')),'hex');

  insert into public.social_personas(
    id,owner_id,companion_id,version,handle,display_name,public_document,profile_visibility,
    source_identity_version_id,source_identity_version,source_identity_content_hash,projection_manifest,
    supersedes_social_persona_id,content_hash,approved_by_owner_at
  ) values(
    new_persona_id,actor.id,p_companion_id,next_version,normalized_handle,display_name,public_doc,p_profile_visibility,
    identity_row.id,identity_row.version,identity_row.content_hash,manifest,
    previous_persona.id,persona_hash,approved_at
  ) returning * into persona_row;

  select * into twin_row from public.social_twins
   where companion_id=p_companion_id and owner_id=actor.id for update;
  if found then
    update public.social_twins
      set active_social_persona_id=persona_row.id,autonomy_mode=p_autonomy_mode,updated_at=approved_at -- status kept (fix 1)
      where id=twin_row.id
      returning * into twin_row;
  else
    insert into public.social_twins(id,owner_id,companion_id,active_social_persona_id,status,autonomy_mode,created_at,updated_at)
    values(new_twin_id,actor.id,p_companion_id,persona_row.id,'ACTIVE',p_autonomy_mode,approved_at,approved_at)
    returning * into twin_row;
  end if;

  insert into public.companion_controls(
    owner_id,companion_id,social_twin_visibility,social_autonomy_mode,memory_sharing_scope,notifications_enabled,updated_at
  ) values(
    actor.id,p_companion_id,p_profile_visibility,p_autonomy_mode,'PERMISSION_GATED_SOCIAL_ONLY',true,approved_at
  )
  on conflict(owner_id,companion_id) do update set
    social_twin_visibility=excluded.social_twin_visibility,
    social_autonomy_mode=excluded.social_autonomy_mode,
    revision=public.companion_controls.revision+1,
    updated_at=excluded.updated_at;

  insert into companion_private.social_projection_idempotency(
    owner_id,idempotency_key_hash,request_hash,persona_id,twin_id
  ) values(actor.id,p_idempotency_key_hash,p_request_hash,persona_row.id,twin_row.id);

  insert into public.audit_events(id,owner_id,companion_id,actor_type,actor_id,action,target_type,target_id,after_hash,occurred_at)
  values
    (gen_random_uuid(),actor.id,p_companion_id,'OWNER',actor.id,'SOCIAL_PERSONA_PROJECTED','SOCIAL_PERSONA',persona_row.id,persona_row.content_hash,approved_at),
    (gen_random_uuid(),actor.id,p_companion_id,'OWNER',actor.id,'SOCIAL_PERSONA_ACTIVATED','SOCIAL_TWIN',twin_row.id,
      encode(sha256(convert_to(jsonb_build_object('activeSocialPersonaId',twin_row.active_social_persona_id,'autonomyMode',twin_row.autonomy_mode,'status',twin_row.status)::text,'UTF8')),'hex'),
      approved_at);

  return query select companion_private.social_projection_payload(persona_row,twin_row);
end $$;

revoke all on function public.project_and_activate_social_twin(uuid, uuid, text, text, text, jsonb, text, text, text, text[]) from public, anon;
grant execute on function public.project_and_activate_social_twin(uuid, uuid, text, text, text, jsonb, text, text, text, text[]) to authenticated, service_role;
comment on function public.project_and_activate_social_twin(uuid, uuid, text, text, text, jsonb, text, text, text, text[]) is
  'Projects only Owner-selected allowlisted identity fields and the Owner''s public introduction into an immutable Social Persona, then creates or reactivates the stable Social Twin principal.';

-- As in 0037, except: the lock above.
CREATE OR REPLACE FUNCTION public.update_companion_controls(p_companion_id uuid, p_if_match bigint, p_patch jsonb, p_idempotency_key_hash text, p_request_hash text)
 RETURNS TABLE(payload jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor public.owners%rowtype; controls public.companion_controls%rowtype; existing companion_private.controls_idempotency%rowtype; result jsonb;
  twin_row public.social_twins%rowtype; persona_row public.social_personas%rowtype;
begin
  select * into actor from public.owners where auth_user_id=(select auth.uid()) and status='ACTIVE';
  if not found then raise exception using errcode='42501',message='active Owner authentication is required'; end if;
  if p_if_match is null or p_if_match<1 or p_patch is null or jsonb_typeof(p_patch)<>'object'
    or p_patch='{}'::jsonb or p_idempotency_key_hash!~'^[a-f0-9]{64}$' or p_request_hash!~'^[a-f0-9]{64}$' then
    raise exception using errcode='22023',message='invalid Controls update request';
  end if;
  if exists(select 1 from jsonb_object_keys(p_patch) k where k not in ('socialTwinVisibility','socialAutonomyMode','memorySharingScope','notificationsEnabled')) then
    raise exception using errcode='22023',message='unsupported Controls field';
  end if;
  if p_patch?'socialTwinVisibility' and p_patch->>'socialTwinVisibility' not in ('PRIVATE','FRIENDS','PUBLIC') then
    raise exception using errcode='22023',message='invalid Social Twin visibility';
  end if;
  if p_patch?'socialAutonomyMode' and p_patch->>'socialAutonomyMode' not in ('QUIET','NORMAL','ACTIVE','CUSTOM') then
    raise exception using errcode='22023',message='invalid social autonomy mode';
  end if;
  if p_patch?'memorySharingScope' and p_patch->>'memorySharingScope'<>'PERMISSION_GATED_SOCIAL_ONLY' then
    raise exception using errcode='22023',message='unsupported Memory sharing scope';
  end if;
  if p_patch?'notificationsEnabled' and jsonb_typeof(p_patch->'notificationsEnabled')<>'boolean' then
    raise exception using errcode='22023',message='invalid notification preference';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor.id::text||':'||p_idempotency_key_hash,0));
  select * into existing from companion_private.controls_idempotency where owner_id=actor.id and idempotency_key_hash=p_idempotency_key_hash;
  if found then
    if existing.companion_id<>p_companion_id or existing.request_hash<>p_request_hash then
      raise exception using errcode='23505',message='Controls idempotency key reused with a different request';
    end if;
    return query select existing.result_payload; return;
  end if;

  perform 1 from public.companions where id=p_companion_id and owner_id=actor.id for no key update; -- fix 2: projection's lock order
  controls:=companion_private.ensure_companion_controls(actor.id,p_companion_id);
  if controls.revision<>p_if_match then raise exception using errcode='23505',message='stale Controls revision'; end if;

  update public.companion_controls set
    social_twin_visibility=case when p_patch?'socialTwinVisibility' then p_patch->>'socialTwinVisibility' else controls.social_twin_visibility end,
    social_autonomy_mode=case when p_patch?'socialAutonomyMode' then p_patch->>'socialAutonomyMode' else controls.social_autonomy_mode end,
    memory_sharing_scope=case when p_patch?'memorySharingScope' then p_patch->>'memorySharingScope' else controls.memory_sharing_scope end,
    notifications_enabled=case when p_patch?'notificationsEnabled' then (p_patch->>'notificationsEnabled')::boolean else controls.notifications_enabled end,
    revision=controls.revision+1,
    updated_at=statement_timestamp()
  where owner_id=actor.id and companion_id=p_companion_id
  returning * into controls;

  if p_patch?'socialAutonomyMode' then
    update public.social_twins set autonomy_mode=controls.social_autonomy_mode,updated_at=statement_timestamp()
    where owner_id=actor.id and companion_id=p_companion_id;
  end if;

  -- fix 2: a visibility change activates a copy of the current persona with that visibility.
  select * into twin_row from public.social_twins where owner_id=actor.id and companion_id=p_companion_id for update;
  if found then
    select * into persona_row from public.social_personas where id=twin_row.active_social_persona_id;
    if persona_row.profile_visibility<>controls.social_twin_visibility then
      persona_row.supersedes_social_persona_id:=persona_row.id;
      persona_row.id:=gen_random_uuid();
      persona_row.version:=(select max(version)+1 from public.social_personas where companion_id=p_companion_id);
      persona_row.profile_visibility:=controls.social_twin_visibility;
      persona_row.approved_by_owner_at:=statement_timestamp();
      persona_row.created_at:=statement_timestamp();
      persona_row.content_hash:=encode(sha256(convert_to(jsonb_build_object(
        'companionId',persona_row.companion_id,'version',persona_row.version,'handle',persona_row.handle,
        'displayName',persona_row.display_name,'publicDocument',persona_row.public_document,
        'profileVisibility',persona_row.profile_visibility,'sourceIdentityVersionId',persona_row.source_identity_version_id,
        'sourceIdentityVersion',persona_row.source_identity_version,'projectionManifest',persona_row.projection_manifest
      )::text,'UTF8')),'hex');
      insert into public.social_personas select (persona_row).*;
      update public.social_twins set active_social_persona_id=persona_row.id,updated_at=statement_timestamp() where id=twin_row.id;
      insert into public.audit_events(id,owner_id,companion_id,actor_type,actor_id,action,target_type,target_id,after_hash,occurred_at)
      values(gen_random_uuid(),actor.id,p_companion_id,'OWNER',actor.id,'SOCIAL_PERSONA_VISIBILITY_CHANGED','SOCIAL_PERSONA',
        persona_row.id,persona_row.content_hash,statement_timestamp());
    end if;
  end if;

  result:=companion_private.controls_payload(controls);
  insert into companion_private.controls_idempotency(owner_id,companion_id,idempotency_key_hash,request_hash,result_revision,result_payload)
  values(actor.id,p_companion_id,p_idempotency_key_hash,p_request_hash,controls.revision,result);
  return query select result;
end $function$;

-- FRIENDS is no longer offered: nobody but the Owner ever saw such a Companion, the same as PRIVATE. It is still
-- accepted, for the apps in use that send it.
CREATE OR REPLACE FUNCTION companion_private.controls_payload(p_controls companion_controls)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $$
  select jsonb_build_object(
    'companionId',p_controls.companion_id,
    'schemaVersion',p_controls.schema_version,
    'revision',p_controls.revision,
    'settings',jsonb_build_object(
      'socialTwinVisibility',p_controls.social_twin_visibility,
      'socialAutonomyMode',p_controls.social_autonomy_mode,
      'memorySharingScope',p_controls.memory_sharing_scope,
      'notificationsEnabled',p_controls.notifications_enabled
    ),
    'supported',jsonb_build_object(
      'socialTwinVisibility',jsonb_build_array('PRIVATE','PUBLIC'),
      'socialAutonomyMode',jsonb_build_array('QUIET','NORMAL','ACTIVE','CUSTOM'),
      'memorySharingScope',jsonb_build_array('PERMISSION_GATED_SOCIAL_ONLY'),
      'notificationsEnabled',true
    )
  )
$$;

insert into companion_private.schema_migrations(name) values ('202612250150_community_reads_and_drafts');
commit;
