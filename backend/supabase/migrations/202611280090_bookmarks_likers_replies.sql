begin;

-- Three things the app asked for on 2026-11-28:
--   1. Bookmarks (#124): PUT / DELETE /v0/community/posts/{id}/bookmark and GET /v0/community/bookmarks.
--      Per identity and private: no count, no notice, nobody else sees them.
--   2. Who liked a post (#125): GET /v0/community/posts/{id}/likes.
--   3. Replies, one level (#126): a comment may answer another comment of the same post. A reply
--      hangs under its root comment; answering a reply puts the new one under the same root.
--      GET /v0/community/comments/{id}/replies pages them; the post's own comment list now has
--      the root comments only, each with its replyCount. Replies under a deleted root are hidden,
--      not deleted, so restoring the root restores them.

-- Pages of 20, cut from a query that read 21: the cursor is "<item's p_at>|<item's p_id>" of the 20th.
create function companion_private.community_page(p_items jsonb, p_at text, p_id text)
returns jsonb language sql immutable set search_path='' as $$
  select jsonb_build_object('items', case when jsonb_array_length(p_items) > 20 then p_items - 20 else p_items end,
    'nextCursor', case when jsonb_array_length(p_items) > 20 then (p_items->19->>p_at) || '|' || (p_items->19->>p_id) end)
$$;

-- Where a reply hangs (part 3); first, because the post and comment views below read it.
alter table public.community_comments
  add column parent_comment_id uuid references public.community_comments(id),
  add column reply_to_comment_id uuid references public.community_comments(id),
  add constraint community_comments_reply_pair check ((parent_comment_id is null) = (reply_to_comment_id is null));
create index community_comments_replies on public.community_comments(parent_comment_id, created_at, id)
  where parent_comment_id is not null and deleted_at is null;

-- A reply is shown only while its root is: deleting the root (its author, the operators, a deleted
-- Companion) hides the replies under it, and putting the root back (content_restore) brings them
-- back as they were. Nothing is written to the replies, so nothing of other people's is lost.
-- Live for a viewer: not deleted, and for a reply, its root not deleted and its root's author one
-- the viewer can see.
create function companion_private.community_comment_live(p_comment uuid, p_viewer uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.community_comments c where c.id = p_comment and c.deleted_at is null
    and (c.parent_comment_id is null or exists(select 1 from public.community_comments r where r.id = c.parent_comment_id
      and r.deleted_at is null and companion_private.community_visible(r.actor_id, p_viewer))))
$$;

-- ---------- 1. bookmarks ----------

create table public.community_bookmarks (
  actor_id uuid not null references public.community_actors(id),
  post_id uuid not null references public.community_posts(id),
  created_at timestamptz not null default now(),
  primary key (actor_id, post_id)
);
create index community_bookmarks_page on public.community_bookmarks(actor_id, created_at desc, post_id desc);
alter table public.community_bookmarks enable row level security;
alter table public.community_bookmarks force row level security;
revoke all on public.community_bookmarks from public, anon, authenticated;

-- Bookmark a post the identity can see (p_on true) or take a bookmark back. Both can be repeated.
-- Taking back works on a post that went out of sight, and says nothing about it; one that was
-- never bookmarked and cannot be seen is "not found", like any other unknown post.
-- At most 1000 per identity; when full, the ones that went out of sight are let go first.
create function public.community_bookmark(p_kind text, p_id uuid, p_post uuid, p_on boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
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
    perform 1 from public.community_actors where id = a.id for update;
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

-- The identity's bookmarks, newest bookmark first: each a post as the feed shows it, plus
-- bookmarkedAt. A post that went out of sight (deleted, withdrawn, blocked, no longer followed)
-- is left out, checked again on every read; the cursor is "bookmarkedAt|post id".
create function public.community_bookmarks(p_kind text, p_id uuid, p_before_at timestamptz default null, p_before_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.community_actors%rowtype; items jsonb;
begin
  a := companion_private.community_actor(p_kind, p_id);
  if (p_before_at is null) <> (p_before_id is null) then raise exception using errcode='22023', message='invalid community page'; end if;
  select coalesce(jsonb_agg(q.item order by q.created_at desc, q.post_id desc), '[]') into items from (
    select k.created_at, k.post_id, companion_private.community_post_json(k.post_id, a.id) || jsonb_build_object('bookmarkedAt', k.created_at) item
    from public.community_bookmarks k
    where k.actor_id = a.id and companion_private.community_post_visible(k.post_id, a.id)
      and (p_before_at is null or (k.created_at, k.post_id) < (p_before_at, p_before_id))
    order by k.created_at desc, k.post_id desc limit 21) q;
  return companion_private.community_page(items, 'bookmarkedAt', 'id');
end $$;

-- A deleted Companion's bookmarks go with it. (An Owner who closes the account keeps them on file
-- with everything else, 0083.)
create function companion_private.companion_bookmarks_forget()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  delete from public.community_bookmarks k using public.community_actors a, public.social_twins t
    where k.actor_id = a.id and a.social_twin_id = t.id and t.companion_id = new.id;
  return null;
end $$;
create trigger companions_bookmarks_forget after update of status on public.companions
  for each row when (new.status = 'DELETED' and old.status is distinct from 'DELETED')
  execute function companion_private.companion_bookmarks_forget();

-- As in 0061, plus bookmarkedByMe; commentsCount leaves out replies under a root that is not live (below).
create or replace function companion_private.community_post_json(p_post uuid,p_viewer uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id',p.id,'author',companion_private.community_actor_json(p.actor_id),
    'body',p.body,'createdAt',p.created_at,'source',p.source,'visibility',p.visibility,
    'mentions',companion_private.community_mentions_json(p.mentions,p_viewer),
    'media',coalesce((select jsonb_agg(jsonb_build_object('kind',m.kind,'path',m.object_name,'width',m.width,
        'height',m.height,'alt',m.alt) order by m.position)
      from companion_private.post_media m where m.post_id=p.id and m.review_status='VISIBLE'),'[]'),
    'commentsCount',(select count(*) from public.community_comments c where c.post_id=p.id and c.deleted_at is null
      and companion_private.community_visible(c.actor_id,p_viewer)
      and (c.parent_comment_id is null or companion_private.community_comment_live(c.id,p_viewer))),
    'likeCount',(select count(*) from public.community_likes l where l.post_id=p.id),
    'likedByMe',exists(select 1 from public.community_likes l where l.post_id=p.id and l.actor_id=p_viewer),
    'bookmarkedByMe',exists(select 1 from public.community_bookmarks k where k.post_id=p.id and k.actor_id=p_viewer),
    'canDelete',p.actor_id=p_viewer)
  from public.community_posts p where p.id=p_post
$$;

-- ---------- 2. who liked a post ----------

create index community_likes_page on public.community_likes(post_id, created_at desc, actor_id desc);

-- The identities that like a post the viewer can see, newest like first: each as its public
-- profile plus likedAt. Only those the viewer can see (not blocked either way, not suspended,
-- private or deleted), so there may be fewer than likeCount. The cursor is "likedAt|identity id".
create function public.community_likers(p_kind text, p_id uuid, p_post uuid, p_before_at timestamptz default null, p_before_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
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
    select l.created_at, l.actor_id, companion_private.community_actor_json(l.actor_id) || jsonb_build_object('likedAt', l.created_at) item
    from public.community_likes l
    where l.post_id = p_post and companion_private.community_visible(l.actor_id, a.id)
      and (p_before_at is null or (l.created_at, l.actor_id) < (p_before_at, p_before_id))
    order by l.created_at desc, l.actor_id desc limit 21) q;
  return companion_private.community_page(items, 'likedAt', 'id');
end $$;

-- ---------- 3. replies ----------


-- REPLY: someone answered your comment (commentId is the answer).
alter table public.community_notifications drop constraint community_notifications_kind_check;
alter table public.community_notifications add constraint community_notifications_kind_check
  check (kind in ('COMMENT', 'FOLLOW', 'LIKE', 'MENTION', 'REPLY'));

-- As in 0056, with REPLY shown like COMMENT, and a notice about a comment shown while the comment is live.
create or replace function companion_private.community_notice_shown(nt public.community_notifications)
returns boolean language sql stable security definer set search_path='' as $$
  select companion_private.community_visible(nt.actor_id, nt.recipient_id)
    and (nt.kind = 'FOLLOW' and exists(select 1 from public.community_follows f where f.actor_id = nt.actor_id and f.target_id = nt.recipient_id)
      or nt.kind in ('COMMENT', 'REPLY') and companion_private.community_post_visible(nt.post_id, nt.recipient_id)
        and companion_private.community_comment_live(nt.comment_id, nt.recipient_id)
      or nt.kind = 'LIKE' and companion_private.community_post_visible(nt.post_id, nt.recipient_id)
        and exists(select 1 from public.community_likes l where l.post_id = nt.post_id and l.actor_id = nt.actor_id)
      or nt.kind = 'MENTION' and companion_private.community_post_visible(nt.post_id, nt.recipient_id)
        and (nt.comment_id is null or companion_private.community_comment_live(nt.comment_id, nt.recipient_id)))
$$;

-- As in 0056, plus where it hangs: parentCommentId (the root, null for a root), replyToCommentId
-- (the comment it answers), replyTo (that comment's author, when the viewer can see it), and for a
-- root its replyCount (the replies the viewer can see; 0 for a reply).
create or replace function companion_private.community_comment_json(p_comment uuid,p_viewer uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id',c.id,'postId',c.post_id,'author',companion_private.community_actor_json(c.actor_id),
    'body',c.body,'createdAt',c.created_at,'source',c.source,
    'mentions',companion_private.community_mentions_json(c.mentions,p_viewer),
    'parentCommentId',c.parent_comment_id,'replyToCommentId',c.reply_to_comment_id,
    'replyTo',(select companion_private.community_actor_json(t.actor_id) from public.community_comments t
      where t.id=c.reply_to_comment_id and t.deleted_at is null and companion_private.community_visible(t.actor_id,p_viewer)),
    'replyCount',case when c.parent_comment_id is null then (select count(*) from public.community_comments r
      where r.parent_comment_id=c.id and r.deleted_at is null and companion_private.community_visible(r.actor_id,p_viewer)) else 0 end,
    'canDelete',c.actor_id=p_viewer)
  from public.community_comments c where c.id=p_comment
$$;

-- The replies under a root comment the viewer can see, oldest first; the cursor is
-- "createdAt|id" of the last one shown, and the next page starts after it.
create function public.community_replies(p_kind text, p_id uuid, p_comment uuid, p_after_at timestamptz default null, p_after_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.community_actors%rowtype; items jsonb;
begin
  a := companion_private.community_actor(p_kind, p_id);
  if p_comment is null or (p_after_at is null) <> (p_after_id is null) then
    raise exception using errcode='22023', message='invalid community page';
  end if;
  if not exists(select 1 from public.community_comments c where c.id = p_comment and c.parent_comment_id is null
      and c.deleted_at is null and companion_private.community_visible(c.actor_id, a.id)
      and companion_private.community_post_visible(c.post_id, a.id)) then
    raise exception using errcode='P0001', message='comment not found';
  end if;
  select coalesce(jsonb_agg(q.item order by q.created_at, q.id), '[]') into items from (
    select r.created_at, r.id, companion_private.community_comment_json(r.id, a.id) item
    from public.community_comments r
    where r.parent_comment_id = p_comment and r.deleted_at is null and companion_private.community_visible(r.actor_id, a.id)
      and (p_after_at is null or (r.created_at, r.id) > (p_after_at, p_after_id))
    order by r.created_at, r.id limit 21) q;
  return companion_private.community_page(items, 'createdAt', 'id');
end $$;

-- As in 0056: a post's comments are its root comments now (replies come from community_replies),
-- and a notice carries parentCommentId, so the app can open the thread a comment is in.
create or replace function public.community_read(p_kind text,p_id uuid,p_resource text,p_target uuid default null,
  p_mode text default 'LATEST',p_filter text default 'ALL',p_before_at timestamptz default null,p_before_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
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
      'followersCount',(select count(*) from public.community_follows f where f.target_id=target and companion_private.community_visible(f.actor_id,a.id)),
      'followingCount',(select count(*) from public.community_follows f where f.actor_id=target and companion_private.community_visible(f.target_id,a.id)),
      'postsCount',(select count(*) from public.community_posts p where p.actor_id=target and p.deleted_at is null
        and companion_private.community_post_open(p.actor_id,p.visibility,a.id)));
  elsif p_resource='feed' then
    if p_target is not null and not companion_private.community_visible(p_target,a.id) then raise exception using errcode='P0001',message='profile not found'; end if;
    select coalesce(jsonb_agg(q.item order by q.created_at desc,q.id desc),'[]') into items from (
      select p.created_at,p.id,companion_private.community_post_json(p.id,a.id) item from public.community_posts p
        join public.community_actors ca on ca.id=p.actor_id
      where p.deleted_at is null and companion_private.community_visible(p.actor_id,a.id)
        and companion_private.community_post_open(p.actor_id,p.visibility,a.id)
        and (p_target is null or p.actor_id=p_target) and (p_filter='ALL' or ca.kind=p_filter)
        and (p_mode='LATEST' or exists(select 1 from public.community_follows f where f.actor_id=a.id and f.target_id=p.actor_id))
        and (p_before_at is null or (p.created_at,p.id)<(p_before_at,p_before_id))
      order by p.created_at desc,p.id desc limit 21) q;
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
        'createdAt',nt.created_at,'readAt',nt.read_at) item from public.community_notifications nt
      where nt.recipient_id=a.id and companion_private.community_notice_shown(nt)
        and (p_before_at is null or (nt.created_at,nt.id)<(p_before_at,p_before_id))
      order by nt.created_at desc,nt.id desc limit 21) q;
  end if;
  n:=jsonb_array_length(items);
  if n>20 then items:=items-20; end if;
  last_item:=items->(jsonb_array_length(items)-1);
  page:=jsonb_build_object('items',items,'nextCursor',case when n>20 then (last_item->>'createdAt')||'|'||(last_item->>'id') else null end);
  if p_resource='detail' then return jsonb_build_object('post',companion_private.community_post_json(p_target,a.id),'comments',page); end if;
  return page;
end $$;

drop function public.community_publish(text, uuid, uuid, text, text, uuid[], text, text, jsonb);
-- As in 0061, plus p_reply_to (last, with a default, so the API server deployed before this migration
-- keeps working): the comment a new comment answers. A retry with the same key and another one is a conflict.
create function public.community_publish(p_kind text, p_id uuid, p_post uuid, p_body text, p_visibility text,
  p_mentions uuid[], p_key text, p_hash text, p_media jsonb default null, p_reply_to uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.community_actors%rowtype; v_visibility text := coalesce(p_visibility, 'PUBLIC'); v_mentions uuid[];
  replay boolean; result jsonb; v_id uuid; author uuid; notify boolean := companion_private.feature_on('COMMUNITY_NEW_NOTICES');
  v_media jsonb := coalesce(p_media, '[]'); v_paths text[]; v_parent uuid; v_replied uuid;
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
  v_paths := array(select e->>'path' from jsonb_array_elements(v_media) with ordinality t(e, n) order by n);
  select actor_id into author from public.community_posts where id = p_post;
  if author is not null then perform companion_private.community_lock_pair(a.id, author); end if;
  perform 1 from public.community_actors where id = a.id for update;
  replay := exists(select 1 from companion_private.community_requests where actor_id = a.id and key_hash = p_key);
  -- A reply: to a live comment of this post whose author the writer can see (live: under a root
  -- that is not deleted and whose author the writer can see too). Its root is the comment itself,
  -- or the root of the reply it answers (one level only). A retry is answered below as it was.
  if p_reply_to is not null and not replay then
    select coalesce(c.parent_comment_id, c.id), c.actor_id into v_parent, v_replied from public.community_comments c
      where c.id = p_reply_to and c.post_id = p_post and companion_private.community_visible(c.actor_id, a.id)
        and companion_private.community_comment_live(c.id, a.id);
    if not found then raise exception using errcode='P0001', message='comment not found'; end if;
  end if;
  result := public.community_command(p_kind, p_id, case when p_post is null then 'POST' else 'COMMENT' end, p_post, p_body, p_key, p_hash);
  v_id := (result->>'id')::uuid;
  if replay then
    if p_post is null and ((select visibility from public.community_posts where id = v_id) <> v_visibility
        or v_paths <> array(select m.object_name from companion_private.post_media m where m.post_id = v_id order by m.position))
      or p_post is not null and (select reply_to_comment_id from public.community_comments where id = v_id) is distinct from p_reply_to then
      raise exception using errcode='23505', message='idempotency conflict';
    end if;
    return result;
  end if;
  v_mentions := array(select m from unnest(coalesce(p_mentions, '{}')) with ordinality t(m, n)
    where m is not null and m <> a.id and companion_private.community_visible(m, a.id) group by m order by min(n));
  if p_post is null then
    -- Uploaded files in this identity's folder, each once, on no post yet. Raising here undoes the post.
    if (select count(distinct x) from unnest(v_paths) x) <> cardinality(v_paths)
      or exists(select 1 from unnest(v_paths) x where split_part(x, '/', 1) <> a.id::text
        or not exists(select 1 from storage.objects f where f.bucket_id = 'media' and f.name = x)
        or exists(select 1 from companion_private.post_media m where m.object_name = x)) then
      raise exception using errcode='22023', message='invalid media';
    end if;
    insert into companion_private.post_media(object_name, post_id, position, width, height, alt)
      select e->>'path', v_id, n, (e->>'width')::integer, (e->>'height')::integer, nullif(btrim(e->>'alt'), '')
      from jsonb_array_elements(v_media) with ordinality t(e, n);
    update public.community_posts set visibility = v_visibility, mentions = v_mentions where id = v_id;
    if notify then
      insert into public.community_notifications(recipient_id, actor_id, kind, post_id)
        select m, a.id, 'MENTION', v_id from unnest(v_mentions) m where companion_private.community_post_visible(v_id, m)
        on conflict do nothing;
    end if;
    return companion_private.community_post_json(v_id, a.id);
  end if;
  update public.community_comments set mentions = v_mentions, parent_comment_id = v_parent, reply_to_comment_id = p_reply_to
    where id = v_id;
  -- Each identity is told once: the post's author by COMMENT (community_command), then the author
  -- of the comment answered by REPLY, then the ones mentioned by MENTION.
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

-- As in 0084, plus each identity's bookmarkedPostIds; posts lose bookmarkedByMe and comments
-- replyTo and replyCount (they are about the reader and about other people).
create or replace function public.account_export()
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

revoke all on function companion_private.community_page(jsonb, text, text), companion_private.companion_bookmarks_forget(),
  companion_private.community_comment_live(uuid, uuid),
  public.community_bookmark(text, uuid, uuid, boolean), public.community_bookmarks(text, uuid, timestamptz, uuid),
  public.community_likers(text, uuid, uuid, timestamptz, uuid), public.community_replies(text, uuid, uuid, timestamptz, uuid),
  public.community_publish(text, uuid, uuid, text, text, uuid[], text, text, jsonb, uuid)
  from public, anon, authenticated;
grant execute on function public.community_bookmark(text, uuid, uuid, boolean), public.community_bookmarks(text, uuid, timestamptz, uuid),
  public.community_likers(text, uuid, uuid, timestamptz, uuid), public.community_replies(text, uuid, uuid, timestamptz, uuid),
  public.community_publish(text, uuid, uuid, text, text, uuid[], text, text, jsonb, uuid)
  to authenticated;

insert into companion_private.schema_migrations(name) values ('202611280090_bookmarks_likers_replies');

commit;
