CREATE OR REPLACE FUNCTION companion_private.life_hour()
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select 7 $function$
;
-- called by: nobody but other functions
