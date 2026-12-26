CREATE OR REPLACE FUNCTION public.world_list(p_companion uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.owned_companion(p_companion);
begin
  return jsonb_build_object('items', coalesce((select jsonb_agg(companion_private.world_json(w) order by w.created_at, w.id)
    from companion_private.world_entries w where w.companion_id = c), '[]'));
end $function$
;
-- called by: companion_api
