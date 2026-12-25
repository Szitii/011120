CREATE OR REPLACE FUNCTION companion_private.share_json(p_kind text, p_post uuid, p_comment uuid, p_viewer uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('kind', p_kind, 'postId', p_post, 'commentId', p_comment, 'available', ok,
    'author', case when ok then companion_private.community_actor_json(w.actor_id) end,
    'excerpt', case when ok then left(btrim(regexp_replace(w.body, '\s+', ' ', 'g')), 120) end,
    'firstImage', case when ok then (select m.object_name from companion_private.post_media m
      where m.post_id = p_post and m.review_status = 'VISIBLE' order by m.position limit 1) end)
  from (select companion_private.share_available(p_kind, p_post, p_comment, p_viewer) as ok) v
  left join lateral (select p.actor_id, p.body from public.community_posts p where p_kind = 'POST' and p.id = p_post
    union all select c.actor_id, c.body from public.community_comments c where p_kind = 'COMMENT' and c.id = p_comment) w on true
$function$
;
-- called by: nobody but other functions
