CREATE OR REPLACE FUNCTION public.companion_mood(p_companion uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('mood', companion_private.mood_now(companion_private.owned_companion(p_companion)))
$function$
;
-- called by: companion_api
