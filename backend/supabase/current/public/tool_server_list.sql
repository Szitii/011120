CREATE OR REPLACE FUNCTION public.tool_server_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform companion_private.chat_owner(); -- signed-in Owners only
  return jsonb_build_object('items', coalesce((select jsonb_agg(companion_private.tool_server_json(s) order by s.position, s.title, s.id)
    from companion_private.tool_servers s where s.enabled and companion_private.feature_on('COMPANION_TOOLS')), '[]'));
end $function$
;
-- called by: companion_api
