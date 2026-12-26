CREATE OR REPLACE FUNCTION companion_admin.content_safety()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'days', (select coalesce(jsonb_agg(to_jsonb(q) order by q.day desc, q.category, q.surface, q.outcome), '[]') from (
      select (h.created_at at time zone 'Asia/Shanghai')::date as day, h.category, h.surface, h.outcome, count(*) as hits
      from companion_private.content_hits h
      where h.created_at >= (((now() at time zone 'Asia/Shanghai')::date - 29)::timestamp at time zone 'Asia/Shanghai')
      group by 1, 2, 3, 4) q),
    'items', (select coalesce(jsonb_agg(q.item order by q.at desc), '[]') from (select * from (
      -- A draft that was published was noted twice, as it was written and as it went out: one line here.
      select distinct on (x.id) h.created_at as at, jsonb_build_object('kind', x.kind, 'id', x.id, 'body', x.body, 'source', x.source, 'createdAt', x.created_at,
          'category', h.category, 'author', companion_private.admin_actor_json(x.actor_id)) as item
      from companion_private.content_hits h
      -- An automatic post is noted by its run: the post is the one published under the run's key (0057).
      cross join lateral (select coalesce((select (p.response->>'id')::uuid from companion_private.agent_runs a
          join companion_private.community_requests p on p.actor_id = a.actor_id
            and p.key_hash = encode(sha256(convert_to(a.id::text || ':AUTO_POST', 'UTF8')), 'hex')
          where a.id = h.item_id), h.item_id) as id) i
      cross join lateral (
        select 'POST' as kind, p.id, p.body, p.source, p.created_at, p.actor_id from public.community_posts p
          where p.id = i.id and p.deleted_at is null and p.visibility <> 'PRIVATE'
        union all
        select 'COMMENT', c.id, c.body, c.source, c.created_at, c.actor_id from public.community_comments c
          join public.community_posts p on p.id = c.post_id and p.deleted_at is null and p.visibility <> 'PRIVATE'
          where c.id = i.id and c.deleted_at is null) x
      where h.outcome = 'COUNTED' and h.surface in ('POST', 'COMMENT', 'COMPANION_POST') and h.created_at > now() - interval '180 days'
        and companion_private.community_profile_available(x.actor_id, null)
      order by x.id, h.created_at desc) once order by once.at desc limit 50) q))
$function$
;
-- called by: companion_admin, companion_support
