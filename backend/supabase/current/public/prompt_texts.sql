CREATE OR REPLACE FUNCTION public.prompt_texts()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_object_agg(key, body), '{}') from companion_private.prompt_texts
$function$
;
-- called by: companion_api
