CREATE OR REPLACE FUNCTION public.agent_like(p_companion uuid, p_post uuid, p_liked boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s companion_private.agent_settings%rowtype; v_view jsonb; reason text; n integer;
  daily constant integer := 50;
begin
  s := companion_private.agent_lock(companion_private.agent_settings_for('COMPANION', p_companion), null);
  v_view := companion_private.agent_settings_json(s);
  reason := companion_private.agent_refusal(s, v_view, 'LIKE', p_post);
  select count(*) into n from public.community_likes where actor_id = s.actor_id
    and created_at >= date_trunc('day', now() at time zone s.time_zone) at time zone s.time_zone;
  if reason is null and p_liked and n >= daily
    and not exists(select 1 from public.community_likes where post_id = p_post and actor_id = s.actor_id) then
    reason := 'DAILY_LIMIT';
  end if;
  if reason is not null then
    return jsonb_build_object('refused', reason, 'likesToday', n, 'dailyLikes', daily, 'settings', v_view);
  end if;
  return public.community_like('COMPANION', p_companion, p_post, p_liked);
end $function$
;
-- called by: companion_api
