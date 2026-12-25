CREATE OR REPLACE FUNCTION public.owner_city_get()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('city', companion_private.owner_city_json(o),
    'updatedAt', (select updated_at from companion_private.owner_cities where owner_id = o))
  from (select companion_private.chat_owner() as o) x
$function$
;
-- called by: companion_api
