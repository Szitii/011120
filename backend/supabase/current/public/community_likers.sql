CREATE OR REPLACE FUNCTION public.community_likers(p_kind text, p_id uuid, p_post uuid, p_before_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$
;
-- called by: companion_api
