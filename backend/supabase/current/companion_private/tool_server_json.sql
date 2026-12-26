CREATE OR REPLACE FUNCTION companion_private.tool_server_json(s companion_private.tool_servers)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select jsonb_build_object('id', s.id, 'key', s.key, 'title', s.title, 'summary', s.summary, 'url', s.url, 'tokenHelp', s.token_help)
$function$
;
-- called by: nobody but other functions
