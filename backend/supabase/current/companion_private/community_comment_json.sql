CREATE OR REPLACE FUNCTION companion_private.community_comment_json(p_comment uuid, p_viewer uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER COST 2000
 SET search_path TO ''
AS $function$
begin
  return (select jsonb_build_object('id',c.id,'postId',c.post_id,'author',companion_private.community_actor_json(c.actor_id),
    'body',c.body,'createdAt',c.created_at,'source',c.source,
    'mentions',companion_private.community_mentions_json(c.mentions,p_viewer),
    'parentCommentId',c.parent_comment_id,'replyToCommentId',c.reply_to_comment_id,
    'replyTo',(select companion_private.community_actor_json(t.actor_id) from public.community_comments t
      where t.id=c.reply_to_comment_id and t.deleted_at is null and companion_private.community_visible(t.actor_id,p_viewer)
        and (t.actor_id=p_viewer or t.actor_id<>all(o.shut))),
    'replyCount',case when c.parent_comment_id is null then (select count(*) from public.community_comments r
      where r.parent_comment_id=c.id and r.deleted_at is null and companion_private.community_visible(r.actor_id,p_viewer)
        and (r.actor_id=p_viewer or r.actor_id<>all(o.shut))) else 0 end,
    'likeCount',(select count(*) from public.community_comment_likes l where l.comment_id=c.id),
    'likedByMe',exists(select 1 from public.community_comment_likes l where l.comment_id=c.id and l.actor_id=p_viewer),
    'canDelete',c.actor_id=p_viewer)
    || case when c.actor_id<>p_viewer and p.actor_id=p_viewer
      then jsonb_build_object('canRemove',true) else '{}' end
  from public.community_comments c join public.community_posts p on p.id=c.post_id
    cross join lateral (select companion_private.community_shut_out(p.actor_id) as shut offset 0) o where c.id=p_comment);
end $function$
;
-- called by: nobody but other functions
