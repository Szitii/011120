CREATE OR REPLACE FUNCTION companion_private.tools_offered(s companion_private.tool_servers, p_tools jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('name', t->>'name', 'description', coalesce(t->>'description', ''),
      'inputSchema', coalesce(t->'inputSchema', '{"type":"object"}'::jsonb), 'confirm', (t->>'name') = any(s.confirm_tools)) order by n), '[]')
  from jsonb_array_elements(p_tools) with ordinality x(t, n)
  where (t->>'name') = any(s.read_tools) or (t->>'name') = any(s.confirm_tools)
$function$
;
-- called by: nobody but other functions
