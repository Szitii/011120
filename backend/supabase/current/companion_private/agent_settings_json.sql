CREATE OR REPLACE FUNCTION companion_private.agent_settings_json(s companion_private.agent_settings)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with day as (select date_trunc('day', now() at time zone s.time_zone) at time zone s.time_zone as start)
  select jsonb_build_object(
    'paused', s.paused, 'autoEnabled', s.auto_enabled, 'intervalMinutes', s.interval_minutes,
    'activeFrom', to_char(s.active_from, 'HH24:MI'), 'activeTo', to_char(s.active_to, 'HH24:MI'),
    'timeZone', s.time_zone, 'canPost', s.can_post, 'canComment', s.can_comment, 'canFollow', s.can_follow,
    'publishMode', s.publish_mode, 'dailyPosts', s.daily_posts, 'dailyComments', s.daily_comments,
    'dailyFollows', s.daily_follows, 'commentsPerPost', s.comments_per_post, 'revision', s.revision,
    'localTime', to_char(now() at time zone s.time_zone, 'FMMM/FMDD HH24:MI'),
    'usage', jsonb_build_object(
      'postsToday', (select count(*) from public.community_posts where actor_id = s.actor_id and created_at >= day.start)
        + (select count(*) from companion_private.agent_drafts where actor_id = s.actor_id and post_id is null
           and status <> 'PUBLISHED' and created_at >= day.start),
      'commentsToday', (select count(*) from public.community_comments where actor_id = s.actor_id and created_at >= day.start)
        + (select count(*) from companion_private.agent_drafts where actor_id = s.actor_id and post_id is not null
           and status <> 'PUBLISHED' and created_at >= day.start),
      'followsToday', (select count(*) from public.audit_events where actor_id = s.actor_id
           and action = 'COMMUNITY_FOLLOW' and occurred_at >= day.start),
      'pendingDrafts', (select count(*) from companion_private.agent_drafts where actor_id = s.actor_id and status = 'PENDING')))
  from day
$function$
;
-- called by: nobody but other functions
