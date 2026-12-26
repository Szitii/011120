CREATE OR REPLACE FUNCTION public.memory_list(p_companion uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.owned_companion(p_companion);
begin
  return jsonb_build_object('items', coalesce((select jsonb_agg(companion_private.memory_json(m) order by m.created_at desc, m.id desc)
    from companion_private.companion_memories m where m.companion_id = c), '[]'));
end $function$
;
-- called by: companion_api
