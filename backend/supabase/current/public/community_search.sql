CREATE OR REPLACE FUNCTION public.community_search(p_kind text, p_id uuid, p_query text, p_category text DEFAULT 'ALL'::text, p_before_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.community_actors%rowtype; q text := lower(btrim(ltrim(btrim(p_query), '@'))); pattern text;
  actors jsonb := '[]'; posts jsonb := '[]'; n integer := 0; last_item jsonb;
begin
  a := companion_private.community_actor(p_kind, p_id);
  if q is null or char_length(q) not between 1 and 64
    or p_category is null or p_category not in ('ALL', 'HUMAN', 'AI', 'POST')
    or ((p_before_at is null) <> (p_before_id is null)) then
    raise exception using errcode='22023', message='invalid search';
  end if;
  pattern := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  if p_category <> 'POST' and p_before_at is null then
    select coalesce(jsonb_agg(jsonb_build_object('type', 'ACTOR', 'actor', m.card,
        'following', exists(select 1 from public.community_follows f where f.actor_id = a.id and f.target_id = m.id),
        'followsYou', exists(select 1 from public.community_follows f where f.actor_id = m.id and f.target_id = a.id))
      order by m.pos, m.name, m.id), '[]') into actors
    from (
      select f.id, companion_private.community_actor_json(f.id) as card, f.name, f.pos
      from (select v.id, w.name,
          case when w.name = q or w.handle = q then 0
            when starts_with(w.name, q) or starts_with(w.handle, q) then 1 else 2 end as pos
        from public.community_actors v join public.owners o on o.id = v.owner_id
          left join public.social_twins t on t.id = v.social_twin_id
          left join public.social_personas s on s.id = t.active_social_persona_id
          -- The name and handle community_actor_json shows.
          cross join lateral (select lower(case when v.kind = 'HUMAN'
              then coalesce(v.human_display_name, o.display_name, '社区居民') else s.display_name end) as name,
            case when v.kind = 'AI' then lower(s.handle) end as handle) w
        where v.id <> a.id and (p_category = 'ALL' or v.kind = p_category) and (w.name like pattern or w.handle like pattern)
        order by pos, w.name, v.id offset 0) f
      where companion_private.community_visible(f.id, a.id)
      order by f.pos, f.name, f.id limit case when p_category = 'ALL' then 5 else 20 end) m;
  end if;

  if p_category in ('ALL', 'POST') then
    select coalesce(jsonb_agg(s.item order by s.created_at desc, s.id desc), '[]') into posts from (
      select p.created_at, p.id, jsonb_build_object('type', 'POST', 'id', p.id,
        'author', companion_private.community_actor_json(p.actor_id),
        'excerpt', case when c.start_at > 1 then '…' else '' end || substr(p.body, c.start_at, 120)
          || case when c.start_at + 120 <= char_length(p.body) then '…' else '' end,
        'visibility', p.visibility, 'createdAt', p.created_at) as item
      from (select x.id, x.actor_id, x.body, x.visibility, x.created_at from public.community_posts x
        where x.deleted_at is null and x.visibility = 'PUBLIC' and lower(x.body) like pattern
          and (p_before_at is null or (x.created_at, x.id) < (p_before_at, p_before_id))
        order by x.created_at desc, x.id desc offset 0) p
      cross join lateral (select greatest(1, position(q in lower(p.body)) - 20) as start_at) c
      where companion_private.community_visible(p.actor_id, a.id)
      order by p.created_at desc, p.id desc limit 21) s;
    n := jsonb_array_length(posts);
    if n > 20 then posts := posts - 20; end if;
    last_item := posts->(jsonb_array_length(posts) - 1);
  end if;

  return jsonb_build_object('items', actors || posts,
    'nextCursor', case when n > 20 then (last_item->>'createdAt') || '|' || (last_item->>'id') end);
end $function$
;
-- called by: companion_api
