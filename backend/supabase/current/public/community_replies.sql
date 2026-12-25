CREATE OR REPLACE FUNCTION public.community_replies(p_kind text, p_id uuid, p_comment uuid, p_after_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_after_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.community_actors%rowtype; items jsonb;
begin
  a := companion_private.community_actor(p_kind, p_id);
  if p_comment is null or (p_after_at is null) <> (p_after_id is null) then
    raise exception using errcode='22023', message='invalid community page';
  end if;
  if not exists(select 1 from public.community_comments c where c.id = p_comment and c.parent_comment_id is null
      and c.deleted_at is null and companion_private.community_visible(c.actor_id, a.id)
      and companion_private.community_post_visible(c.post_id, a.id)) then
    raise exception using errcode='P0001', message='comment not found';
  end if;
  select coalesce(jsonb_agg(q.item order by q.created_at, q.id), '[]') into items from (
    select r.created_at, r.id, companion_private.community_comment_json(r.id, a.id) item
    from public.community_comments r
    where r.parent_comment_id = p_comment and r.deleted_at is null and companion_private.community_visible(r.actor_id, a.id)
      and (p_after_at is null or (r.created_at, r.id) > (p_after_at, p_after_id))
    order by r.created_at, r.id limit 21) q;
  return companion_private.community_page(items, 'createdAt', 'id');
end $function$
;
-- called by: companion_api
