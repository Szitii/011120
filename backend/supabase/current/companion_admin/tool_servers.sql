CREATE OR REPLACE FUNCTION companion_admin.tool_servers()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'key', s.key, 'title', s.title, 'summary', s.summary, 'url', s.url,
      'tokenHelp', s.token_help, 'readTools', to_jsonb(s.read_tools), 'confirmTools', to_jsonb(s.confirm_tools), 'enabled', s.enabled,
      'position', s.position, 'updatedAt', s.updated_at,
      'connected', (select count(*) from companion_private.companion_tools k where k.server_id = s.id),
      'calls', (select count(*) from companion_private.tool_calls x where x.server_key = s.key and x.created_at > now() - interval '7 days'),
      'failed', (select count(*) from companion_private.tool_calls x where x.server_key = s.key and not x.ok and x.created_at > now() - interval '7 days'))
    order by s.position, s.title, s.id), '[]')
  from companion_private.tool_servers s
$function$
;
-- called by: companion_admin
