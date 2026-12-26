CREATE OR REPLACE FUNCTION public.agent_key_list(p_companion uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.owned_companion(p_companion);
begin
  return jsonb_build_object('items', coalesce((select jsonb_agg(companion_private.agent_key_json(k) order by k.created_at desc)
    from companion_private.agent_keys k where k.companion_id = c), '[]'));
end $function$
;
-- called by: companion_api
