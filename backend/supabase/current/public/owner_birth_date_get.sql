CREATE OR REPLACE FUNCTION public.owner_birth_date_get()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select companion_private.owner_birth_date_json(companion_private.chat_owner())
$function$
;
-- called by: companion_api
