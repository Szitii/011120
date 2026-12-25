CREATE OR REPLACE FUNCTION public.content_sexual_block()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select companion_private.feature_on('CONTENT_SEXUAL_BLOCK')
$function$
;
-- called by: companion_api
