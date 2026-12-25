CREATE OR REPLACE FUNCTION public.agent_update_settings(p_kind text, p_id uuid, p_settings jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s companion_private.agent_settings%rowtype; owner uuid;
begin
  s := companion_private.agent_settings_for(p_kind, p_id);
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = p_settings->>'timeZone') then
    raise exception using errcode='22023', message='unknown time zone';
  end if;
  update companion_private.agent_settings set
    paused = (p_settings->>'paused')::boolean,
    auto_enabled = (p_settings->>'autoEnabled')::boolean,
    interval_minutes = (p_settings->>'intervalMinutes')::integer,
    active_from = (p_settings->>'activeFrom')::time,
    active_to = (p_settings->>'activeTo')::time,
    time_zone = p_settings->>'timeZone',
    can_post = (p_settings->>'canPost')::boolean,
    can_comment = (p_settings->>'canComment')::boolean,
    can_follow = (p_settings->>'canFollow')::boolean,
    publish_mode = p_settings->>'publishMode',
    daily_posts = (p_settings->>'dailyPosts')::integer,
    daily_comments = (p_settings->>'dailyComments')::integer,
    daily_follows = (p_settings->>'dailyFollows')::integer,
    comments_per_post = (p_settings->>'commentsPerPost')::integer,
    revision = revision + 1
  where actor_id = s.actor_id and revision = (p_settings->>'revision')::integer
  returning * into s;
  if not found then raise exception using errcode='23505', message='agent settings revision conflict'; end if;
  select owner_id into owner from public.community_actors where id = s.actor_id;
  insert into public.audit_events(owner_id, actor_type, actor_id, action, target_type, target_id)
    values (owner, 'OWNER', owner, 'AGENT_UPDATE_SETTINGS', 'COMMUNITY_ACTOR', s.actor_id);
  return companion_private.agent_settings_json(s);
end $function$
;
-- called by: companion_api
