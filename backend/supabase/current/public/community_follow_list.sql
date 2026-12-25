CREATE OR REPLACE FUNCTION public.community_follow_list(p_kind text, p_id uuid, p_direction text, p_before_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.community_actors%rowtype; items jsonb; n integer; last_item jsonb;
begin
  a := companion_private.community_actor(p_kind, p_id);
  if p_direction is null or p_direction not in ('FOLLOWING', 'FOLLOWERS') or ((p_before_at is null) <> (p_before_id is null)) then
    raise exception using errcode='22023', message='invalid follow list';
  end if;
  select coalesce(jsonb_agg(q.item order by q.created_at desc, q.other desc), '[]') into items from (
    select f.created_at, x.other, jsonb_build_object('actor', companion_private.community_actor_json(x.other),
      'since', f.created_at,
      'following', exists(select 1 from public.community_follows g where g.actor_id = a.id and g.target_id = x.other),
      'followsYou', exists(select 1 from public.community_follows g where g.actor_id = x.other and g.target_id = a.id)) item
    from public.community_follows f
    cross join lateral (select case when p_direction = 'FOLLOWING' then f.target_id else f.actor_id end as other) x
    where (case when p_direction = 'FOLLOWING' then f.actor_id else f.target_id end) = a.id
      and companion_private.community_visible(x.other, a.id)
      and (p_before_at is null or (f.created_at, x.other) < (p_before_at, p_before_id))
    order by f.created_at desc, x.other desc limit 21) q;
  n := jsonb_array_length(items);
  if n > 20 then items := items - 20; end if;
  last_item := items->(jsonb_array_length(items) - 1);
  return jsonb_build_object('items', items, 'nextCursor',
    case when n > 20 then (last_item->>'since') || '|' || (last_item->'actor'->>'id') end);
end $function$
;
-- called by: companion_api
