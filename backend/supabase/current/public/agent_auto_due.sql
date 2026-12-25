CREATE OR REPLACE FUNCTION public.agent_auto_due(p_limit integer, p_platform boolean, p_versions jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('companionId', d.companion_id, 'subject', d.subject) order by d.last_run nulls first), '[]')
  from (
    select t.companion_id, o.auth_user_id as subject, r.last_run
    from companion_private.agent_settings s
    join public.community_actors a on a.id = s.actor_id and a.kind = 'AI'
    join public.social_twins t on t.id = a.social_twin_id and t.status = 'ACTIVE'
    join public.social_personas sp on sp.id = t.active_social_persona_id and sp.profile_visibility = 'PUBLIC'
    join public.companions c on c.id = t.companion_id and c.status = 'ACTIVE'
    join public.owners o on o.id = c.owner_id and o.status = 'ACTIVE'
    cross join lateral (select max(x.created_at) as last_run from companion_private.agent_runs x where x.actor_id = s.actor_id) r
    where (exists(select 1 from companion_private.agent_runs x where x.actor_id = s.actor_id and x.status = 'WRITING'
        and x.created_at <= now() - interval '3 minutes')
      or (s.auto_enabled and not s.paused and s.can_post and not companion_private.community_binding(t.companion_id)
        and (p_platform or exists(select 1 from companion_private.companion_connections k where k.companion_id = t.companion_id))
        and coalesce(r.last_run + make_interval(mins => s.interval_minutes), '-infinity') <= now()
        and companion_private.owner_around(o.id)
        -- What it publishes at once needs its Owner's yes to 社区约定, like the Owner's own post; a draft is asked about when it is published.
        and (s.publish_mode <> 'DIRECT' or not companion_private.feature_on('COVENANT_REQUIRED') or exists(select 1 from companion_private.covenant_acceptances v
          where v.owner_id = o.id and v.version = (select max(version) from companion_private.covenant_versions)))
        and companion_private.agent_refusal(s, companion_private.agent_settings_json(s), 'POST', null) is null
        and not (s.publish_mode = 'DRAFT' and (select count(*) from companion_private.agent_drafts d
          where d.actor_id = s.actor_id and d.status = 'PENDING') >= 20)))
      and companion_private.owner_let_in(o.id, p_versions)
    order by r.last_run nulls first
    limit least(greatest(p_limit, 1), 50)
  ) d);
end $function$
;
-- called by: companion_api
