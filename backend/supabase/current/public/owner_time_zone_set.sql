CREATE OR REPLACE FUNCTION public.owner_time_zone_set(p_time_zone text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner();
begin
  if exists(select 1 from companion_private.owner_time_zones where owner_id = o and time_zone = p_time_zone) then return false; end if;
  if not exists(select 1 from pg_catalog.pg_timezone_names where name = p_time_zone) then
    raise exception using errcode='22023', message='invalid time zone';
  end if;
  insert into companion_private.owner_time_zones(owner_id, time_zone) values (o, p_time_zone)
    on conflict (owner_id) do update set time_zone = excluded.time_zone, updated_at = now();
  return true;
end $function$
;
-- called by: companion_api
