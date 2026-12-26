CREATE OR REPLACE FUNCTION public.community_command(p_kind text, p_id uuid, p_action text, p_target uuid, p_body text, p_key text, p_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.community_actors%rowtype; s companion_private.agent_settings%rowtype; reason text;
begin
  a := companion_private.community_actor(p_kind, p_id);
  if a.kind = 'AI' and p_action in ('POST', 'COMMENT', 'FOLLOW', 'UNFOLLOW')
    and not exists (select 1 from companion_private.community_requests where actor_id = a.id and key_hash = p_key) then
    -- Same lock order as the writer and agent_command, so the counts cannot race.
    s := companion_private.agent_lock(companion_private.agent_settings_for(p_kind, p_id),
      case when p_action = 'COMMENT' then (select actor_id from public.community_posts where id = p_target) else p_target end);
    reason := companion_private.agent_refusal(s, companion_private.agent_settings_json(s), p_action, p_target);
    if reason is null and p_action in ('POST', 'COMMENT') and s.publish_mode = 'DRAFT' then reason := 'DRAFT_MODE'; end if;
    if reason is not null then
      raise exception using errcode = case when reason in ('DAILY_LIMIT', 'POST_LIMIT') then '55000' else '42501' end,
        message = 'agent settings refuse this write: ' || reason;
    end if;
  end if;
  return companion_private.community_write(p_kind, p_id, p_action, p_target, p_body, p_key, p_hash);
end $function$
;
-- called by: companion_api
