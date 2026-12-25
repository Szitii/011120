CREATE OR REPLACE FUNCTION companion_private.follow_up_days()
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select 3 $function$
;
-- called by: nobody but other functions
