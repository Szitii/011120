CREATE OR REPLACE FUNCTION companion_private.data_controller()
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select pg_catalog.pg_has_role(session_user, 'companion_controller', 'MEMBER')
$function$
;
-- called by: nobody but other functions
