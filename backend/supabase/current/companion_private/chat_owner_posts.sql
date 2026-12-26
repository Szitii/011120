CREATE OR REPLACE FUNCTION companion_private.chat_owner_posts(p_chat uuid, p_actor uuid, p_human uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('postId', q.id, 'postedAt', q.created_at, 'body', left(q.body, 200),
      'images', (select count(*) from companion_private.post_media i where i.post_id = q.id and i.review_status = 'VISIBLE'),
      'likes', (select count(*) from public.community_likes l where l.post_id = q.id),
      'comments', (select count(*) from public.community_comments k where k.post_id = q.id and k.deleted_at is null
        and companion_private.community_visible(k.actor_id, p_actor)))
      order by q.created_at desc, q.id desc), '[]')
  from (select p.* from public.community_posts p
    where p_actor is not null and p.actor_id = p_human and p.deleted_at is null and p.created_at > now() - interval '7 days'
      and companion_private.community_post_visible(p.id, p_actor)
      and not exists(select 1 from public.community_comments k where k.post_id = p.id and k.actor_id = p_actor and k.deleted_at is null)
      and not exists(select 1 from companion_private.chat_messages s where s.chat_id = p_chat and s.share_post_id = p.id)
    order by p.created_at desc, p.id desc limit 3) q
$function$
;
-- called by: nobody but other functions
