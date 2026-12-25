CREATE OR REPLACE FUNCTION companion_private.dm_shared_json(p_share jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when jsonb_typeof(p_share) = 'object' then p_share || coalesce((
    select jsonb_build_object('state', q.state, 'author', companion_private.admin_actor_json(x.actor_id), 'body', case when q.state in ('SHOWN', 'GONE') then x.body end,
      'images', case when q.state = 'SHOWN' and x.kind = 'POST' then coalesce((select jsonb_agg(m.object_name order by m.position)
        from companion_private.post_media m where m.post_id = x.id and m.review_status = 'VISIBLE'), '[]') else '[]'::jsonb end)
    from (
      select 'POST' as kind, p.id, p.actor_id, p.body, p.deleted_at, p.visibility from public.community_posts p
        where p_share->>'kind' = 'POST' and p.id = (p_share->>'postId')::uuid
      union all
      select 'COMMENT', c.id, c.actor_id, c.body, c.deleted_at, p.visibility from public.community_comments c join public.community_posts p on p.id = c.post_id
        where p_share->>'kind' = 'COMMENT' and c.id = (p_share->>'commentId')::uuid) x
    join public.community_actors a on a.id = x.actor_id
    cross join lateral (select case when companion_private.data_hidden(a.owner_id) then 'CLOSED' when x.deleted_at is not null then 'GONE'
      when x.visibility = 'PRIVATE' then 'PRIVATE' else 'SHOWN' end as state) q),
    jsonb_build_object('state', 'GONE', 'author', null, 'body', null, 'images', '[]'::jsonb)) end
$function$
;
-- called by: nobody but other functions
