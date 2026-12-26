CREATE OR REPLACE FUNCTION companion_private.owner_content_page(p_owner uuid, p_type text, p_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with x as (
    (select p.created_at, p.id, jsonb_build_object('id', p.id, 'author', companion_private.community_actor_json(p.actor_id) - '{bio,avatar}'::text[],
        'body', case when p.deleted_at is null and p.visibility = 'PRIVATE' then '（仅作者自己可见，不显示正文）' else p.body end,
        'source', p.source, 'createdAt', p.created_at, 'deletedAt', p.deleted_at,
        'images', (select count(*) from companion_private.post_media m where m.post_id = p.id),
        'removedByAdmin', p.deleted_at is not null and p.body = companion_private.admin_removed_text()) as item
      from public.community_posts p join public.community_actors a on a.id = p.actor_id
      where p_type = 'POST' and a.owner_id = p_owner and (p_at is null or (p.created_at, p.id) < (p_at, p_id))
      order by p.created_at desc, p.id desc limit 31)
    union all
    (select c.created_at, c.id, jsonb_build_object('id', c.id, 'postId', c.post_id,
        'author', companion_private.community_actor_json(c.actor_id) - '{bio,avatar}'::text[],
        'body', case when (c.deleted_at is null or c.removed_by_post_author) and exists(select 1 from public.community_posts p where p.id = c.post_id and p.visibility = 'PRIVATE')
          then '（在一条仅作者自己可见的帖子下，不显示正文）' else c.body end,
        'source', c.source, 'createdAt', c.created_at, 'deletedAt', c.deleted_at,
        'removedByAdmin', c.deleted_at is not null and c.body = companion_private.admin_removed_text(), 'removedByPostAuthor', c.removed_by_post_author)
      from public.community_comments c join public.community_actors a on a.id = c.actor_id
      where p_type = 'COMMENT' and a.owner_id = p_owner and (p_at is null or (c.created_at, c.id) < (p_at, p_id))
      order by c.created_at desc, c.id desc limit 31)),
  n as (select x.*, row_number() over (order by x.created_at desc, x.id desc) as n from x)
  select jsonb_build_object('items', coalesce(jsonb_agg(n.item order by n.n) filter (where n.n <= 30), '[]'),
    'next', case when count(*) > 30 then (select jsonb_build_object('at', m.created_at, 'id', m.id) from n m where m.n = 30) end)
  from n
$function$
;
-- called by: nobody but other functions
