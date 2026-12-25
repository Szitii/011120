CREATE OR REPLACE FUNCTION public.owner_city_set(p_name text, p_latitude double precision, p_longitude double precision, p_zone text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner(); v_name text := btrim(p_name);
begin
  if v_name is null then
    delete from companion_private.owner_cities where owner_id = o;
  elsif v_name !~ '\S' or char_length(v_name) > 40 or v_name ~ '[[:cntrl:]]'
    or p_latitude is null or p_latitude not between -90 and 90 or p_longitude is null or p_longitude not between -180 and 180
    or not exists (select 1 from pg_catalog.pg_timezone_names where name = p_zone) then
    raise exception using errcode='22023', message='invalid city';
  else
    insert into companion_private.owner_cities(owner_id, name, latitude, longitude, time_zone) values (o, v_name, p_latitude, p_longitude, p_zone)
      on conflict (owner_id) do update set name = excluded.name, latitude = excluded.latitude, longitude = excluded.longitude,
        time_zone = excluded.time_zone, updated_at = now();
  end if;
  return public.owner_city_get();
end $function$
;
-- called by: companion_api
