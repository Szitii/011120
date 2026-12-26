CREATE OR REPLACE FUNCTION companion_private.data_level()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when companion_private.data_controller() then 'CLEAR' else coalesce((select d.level from companion_private.data_access d
    join pg_catalog.pg_roles r on r.oid = d.role_oid and r.rolname = d.login where r.rolname = session_user), 'NONE') end
$function$
;
-- called by: nobody but other functions
