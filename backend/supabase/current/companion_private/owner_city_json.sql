CREATE OR REPLACE FUNCTION companion_private.owner_city_json(p_owner uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('name', name, 'latitude', latitude, 'longitude', longitude, 'timeZone', time_zone)
  from companion_private.owner_cities where owner_id = p_owner
$function$
;
-- called by: nobody but other functions
