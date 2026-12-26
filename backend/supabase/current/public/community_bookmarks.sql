CREATE OR REPLACE FUNCTION public.community_bookmarks(p_kind text, p_id uuid, p_before_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid)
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
    select k.created_at, k.post_id, companion_private.community_post_json(k.post_id, a.id) || jsonb_build_object('bookmarkedAt', k.created_at) item
    from public.community_bookmarks k
    where k.actor_id = a.id and companion_private.community_post_visible(k.post_id, a.id)
      and (p_before_at is null or (k.created_at, k.post_id) < (p_before_at, p_before_id))
    order by k.created_at desc, k.post_id desc limit 21) q;
  return companion_private.community_page(items, 'bookmarkedAt', 'id');
end $function$
;
-- called by: companion_api
