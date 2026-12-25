CREATE OR REPLACE FUNCTION public.companion_tool_list(p_companion uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.owned_companion(p_companion);
begin
  return jsonb_build_object('maxServers', 3,
    'items', coalesce((select jsonb_agg(jsonb_build_object('server', companion_private.tool_server_json(s), 'available', s.enabled,
        'tokenHint', k.secret_hint, 'connectedAt', k.created_at,
        'tools', case when s.enabled then (select coalesce(jsonb_agg(o - 'inputSchema'), '[]')
          from jsonb_array_elements(companion_private.tools_offered(s, k.tools)) o) else '[]'::jsonb end) order by k.created_at, s.id)
      from companion_private.companion_tools k join companion_private.tool_servers s on s.id = k.server_id
      where k.companion_id = c), '[]'));
end $function$
;
-- called by: companion_api
