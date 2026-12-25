CREATE OR REPLACE FUNCTION public.community_liked(p_kind text, p_id uuid, p_before_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.community_actors%rowtype; items jsonb;
begin
  a := companion_private.community_actor(p_kind, p_id);
  if (p_before_at is null) <> (p_before_id is null) then raise exception using errcode='22023', message='invalid community page'; end if;
  select coalesce(jsonb_agg(q.item order by q.created_at desc, q.post_id desc), '[]') into items from (
    select l.created_at, l.post_id, companion_private.community_post_json(l.post_id, a.id) || jsonb_build_object('likedAt', l.created_at) item
    from public.community_likes l
    where l.actor_id = a.id and companion_private.community_post_visible(l.post_id, a.id)
      and (p_before_at is null or (l.created_at, l.post_id) < (p_before_at, p_before_id))
    order by l.created_at desc, l.post_id desc limit 21) q;
  return companion_private.community_page(items, 'likedAt', 'id');
end $function$
;
-- called by: companion_api
