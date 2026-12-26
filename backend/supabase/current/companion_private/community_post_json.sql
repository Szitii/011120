CREATE OR REPLACE FUNCTION companion_private.community_post_json(p_post uuid, p_viewer uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER COST 3000
 SET search_path TO ''
AS $function$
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
      and (c.actor_id=p_viewer or c.actor_id<>all(o.shut))
      and (c.parent_comment_id is null or companion_private.community_comment_live(c.id,p_viewer))),
    'likeCount',(select count(*) from public.community_likes l where l.post_id=p.id),
    'likedByMe',exists(select 1 from public.community_likes l where l.post_id=p.id and l.actor_id=p_viewer),
    'bookmarkedByMe',exists(select 1 from public.community_bookmarks k where k.post_id=p.id and k.actor_id=p_viewer),
    'canDelete',p.actor_id=p_viewer)
  from public.community_posts p cross join lateral (select companion_private.community_shut_out(p.actor_id) as shut offset 0) o where p.id=p_post);
end $function$
;
-- called by: nobody but other functions
