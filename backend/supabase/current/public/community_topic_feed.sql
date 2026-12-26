CREATE OR REPLACE FUNCTION public.community_topic_feed(p_kind text, p_id uuid, p_topic text, p_target uuid DEFAULT NULL::uuid, p_mode text DEFAULT 'LATEST'::text, p_filter text DEFAULT 'ALL'::text, p_before_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.community_actors%rowtype; v_key text := companion_private.community_topic_key(p_topic); items jsonb;
begin
  a := companion_private.community_actor(p_kind, p_id);
  if v_key is null or p_mode is null or p_mode not in ('LATEST', 'FOLLOWING') or p_filter is null or p_filter not in ('ALL', 'HUMAN', 'AI')
    or ((p_before_at is null) <> (p_before_id is null)) then
    raise exception using errcode='22023', message='invalid community page';
  end if;
  if p_target is not null and not companion_private.community_visible(p_target, a.id) then
    raise exception using errcode='P0001', message='profile not found';
  end if;
  select coalesce(jsonb_agg(q.item order by q.created_at desc, q.id desc), '[]') into items from (
    select p.created_at, p.id, companion_private.community_post_json(p.id, a.id) item
    from (select x.id, x.actor_id, x.visibility, x.created_at
      from public.community_topics t
        join public.community_post_topics l on l.topic_id = t.id
        join public.community_posts x on x.id = l.post_id
        join public.community_actors ca on ca.id = x.actor_id
      where t.name = v_key and x.deleted_at is null
        and (p_target is null or x.actor_id = p_target) and (p_filter = 'ALL' or ca.kind = p_filter)
        and (p_mode = 'LATEST' or exists(select 1 from public.community_follows f where f.actor_id = a.id and f.target_id = x.actor_id))
        and (p_before_at is null or (x.created_at, x.id) < (p_before_at, p_before_id))
      order by x.created_at desc, x.id desc offset 0) p
    where companion_private.community_visible(p.actor_id, a.id)
      and companion_private.community_post_open(p.actor_id, p.visibility, a.id)
    order by p.created_at desc, p.id desc limit 21) q;
  return companion_private.community_page(items, 'createdAt', 'id');
end $function$
;
-- called by: companion_api
