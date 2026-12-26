CREATE OR REPLACE FUNCTION public.connection_get(p_companion uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.owned_companion(p_companion);
begin
  return companion_private.connection_json(c);
end $function$
;
-- called by: companion_api
