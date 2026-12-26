CREATE OR REPLACE FUNCTION public.companion_tool_secrets(p_companion uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.owned_companion(p_companion);
begin
  return jsonb_build_object(
    'left', greatest(0, (select q.daily_tool_calls from companion_private.chat_quota q) - companion_private.tool_calls_used()),
    'servers', case when not companion_private.feature_on('COMPANION_TOOLS') then '[]'::jsonb else
      coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'key', s.key, 'title', s.title, 'url', s.url, 'secret', k.secret,
          'tools', companion_private.tools_offered(s, k.tools)) order by k.created_at, s.id)
        from companion_private.companion_tools k join companion_private.tool_servers s on s.id = k.server_id
        where k.companion_id = c and s.enabled), '[]') end);
end $function$
;
-- called by: companion_api
