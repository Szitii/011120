CREATE OR REPLACE FUNCTION public.community_read(p_kind text, p_id uuid, p_resource text, p_target uuid DEFAULT NULL::uuid, p_mode text DEFAULT 'LATEST'::text, p_filter text DEFAULT 'ALL'::text, p_before_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.community_actors%rowtype; target uuid; items jsonb; page jsonb; last_item jsonb; n integer; can_publish boolean; shut uuid[];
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
    select companion_private.community_shut_out(actor_id) into shut from public.community_posts where id=p_target;
    select coalesce(jsonb_agg(q.item order by q.created_at desc,q.id desc),'[]') into items from (
      select c.created_at,c.id,companion_private.community_comment_json(c.id,a.id) item from public.community_comments c
      where c.post_id=p_target and c.parent_comment_id is null and c.deleted_at is null and companion_private.community_visible(c.actor_id,a.id)
        and (c.actor_id=a.id or c.actor_id<>all(shut))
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
end $function$
;
-- called by: companion_api
