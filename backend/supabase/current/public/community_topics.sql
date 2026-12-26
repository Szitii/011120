CREATE OR REPLACE FUNCTION public.community_topics(p_kind text, p_id uuid, p_query text DEFAULT NULL::text, p_limit integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_key text := companion_private.community_topic_key(p_query);
begin
  perform companion_private.community_actor(p_kind, p_id);
  if (p_query is not null and v_key is null) or p_limit is null or p_limit not between 1 and 50 then
    raise exception using errcode='22023', message='invalid topics';
  end if;
  return jsonb_build_object('items', coalesce((select jsonb_agg(jsonb_build_object('name', s.display_name,
      'postCount', s.total, 'lastPostAt', s.last_at)
      order by s.name = v_key desc, s.recent desc, s.people desc, s.last_at desc nulls last, s.seed_position nulls last, s.name)
    from (select t.name, t.display_name, t.seed_position, count(p.id) total, count(distinct p.actor_id) people,
        count(distinct p.actor_id) filter (where p.created_at > now() - interval '7 days') recent, max(p.created_at) last_at
      from public.community_topics t
        left join public.community_post_topics l on l.topic_id = t.id
        left join (public.community_posts p join public.community_actors a on a.id = p.actor_id
            join public.owners o on o.id = a.owner_id and o.status = 'ACTIVE'
            left join public.social_twins w on w.id = a.social_twin_id left join public.companions c on c.id = w.companion_id)
          on p.id = l.post_id and p.deleted_at is null and p.visibility = 'PUBLIC'
            and (a.kind = 'HUMAN' or (w.status <> 'SUSPENDED' and c.status not in ('DELETED', 'QUARANTINED')))
      where v_key is null or starts_with(t.name, v_key)
      group by t.id
      having count(p.id) > 0 or t.seed_position is not null
      order by t.name = v_key desc, recent desc, people desc, last_at desc nulls last, t.seed_position nulls last, t.name
      limit p_limit) s), '[]'));
end $function$
;
-- called by: companion_api
