CREATE OR REPLACE FUNCTION public.covenant()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select companion_private.covenant_json(companion_private.chat_owner())
$function$
;
-- called by: companion_api
