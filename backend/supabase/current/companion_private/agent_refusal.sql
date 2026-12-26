CREATE OR REPLACE FUNCTION companion_private.agent_refusal(s companion_private.agent_settings, v_view jsonb, p_action text, p_target uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare t time := (now() at time zone s.time_zone)::time;
begin
  return case
    when s.paused then 'PAUSED'
    when (p_action = 'POST' and not s.can_post) or (p_action = 'COMMENT' and not s.can_comment)
      or (p_action in ('FOLLOW', 'UNFOLLOW') and not s.can_follow) then 'NOT_ALLOWED'
    when s.active_from < s.active_to and not (t >= s.active_from and t < s.active_to) then 'OUTSIDE_HOURS'
    when s.active_from > s.active_to and not (t >= s.active_from or t < s.active_to) then 'OUTSIDE_HOURS'
    when p_action = 'POST' and (v_view->'usage'->>'postsToday')::integer >= s.daily_posts then 'DAILY_LIMIT'
    when p_action = 'COMMENT' and (v_view->'usage'->>'commentsToday')::integer >= s.daily_comments then 'DAILY_LIMIT'
    when p_action = 'FOLLOW' and (v_view->'usage'->>'followsToday')::integer >= s.daily_follows then 'DAILY_LIMIT'
    when p_action = 'COMMENT' and
      (select count(*) from public.community_comments where actor_id = s.actor_id and post_id = p_target)
      + (select count(*) from companion_private.agent_drafts where actor_id = s.actor_id and post_id = p_target and status = 'PENDING')
      >= s.comments_per_post then 'POST_LIMIT'
  end;
end $function$
;
-- called by: nobody but other functions
