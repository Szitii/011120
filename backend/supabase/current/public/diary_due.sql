CREATE OR REPLACE FUNCTION public.diary_due(p_limit integer, p_platform boolean, p_versions jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('companionId', d.companion_id, 'subject', d.subject) order by d.last_done nulls first), '[]')
  from (
    select s.companion_id, o.auth_user_id as subject, e.last_done
    from companion_private.diary_settings s
    join public.companions c on c.id = s.companion_id and c.status = 'ACTIVE'
    join public.owners o on o.id = c.owner_id and o.status = 'ACTIVE'
    cross join lateral (select max(x.created_at) filter (where x.status in ('DONE', 'DELETED')) as last_done,
        max(x.created_at) filter (where x.status = 'FAILED') as last_failed,
        bool_or(x.status = 'WRITING' and x.created_at > now() - interval '3 minutes') as writing,
        greatest(max(x.covers_until) filter (where x.status in ('DONE', 'DELETED')), now() - interval '3 days') as since
      from companion_private.diary_entries x where x.companion_id = s.companion_id) e
    where s.auto_write and s.frequency <> 'OFF'
      and (p_platform or exists(select 1 from companion_private.companion_connections k where k.companion_id = s.companion_id))
      and coalesce(e.last_done + companion_private.diary_interval(s.frequency), '-infinity') <= now()
      and coalesce(e.last_failed + interval '1 hour', '-infinity') <= now()
      and not coalesce(e.writing, false)
      and (s.frequency = 'OFTEN' or extract(hour from now() at time zone companion_private.companion_zone(s.companion_id)) >= 21)
      and companion_private.chat_binding(o.id, s.companion_id) is null
      and companion_private.owner_around(o.id)
      and companion_private.owner_let_in(o.id, p_versions)
      and (exists(select 1 from companion_private.chat_messages h join companion_private.chats ch on ch.id = h.chat_id
            where ch.direct_companion_id = s.companion_id and h.companion_id is null and h.status = 'SENT'
              and h.shown_at > coalesce(e.since, now() - interval '3 days'))
        or exists(select 1 from public.community_posts p join public.community_actors a on a.id = p.actor_id
            join public.social_twins t on t.id = a.social_twin_id
            where t.companion_id = s.companion_id and p.deleted_at is null and p.created_at > coalesce(e.since, now() - interval '3 days'))
        or exists(select 1 from public.community_comments m join public.community_actors a on a.id = m.actor_id
            join public.social_twins t on t.id = a.social_twin_id
            where t.companion_id = s.companion_id and m.deleted_at is null and m.created_at > coalesce(e.since, now() - interval '3 days')))
    order by e.last_done nulls first
    limit greatest(0, least(p_limit, 100))) d);
end $function$
;
-- called by: companion_api
