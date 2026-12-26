CREATE OR REPLACE FUNCTION companion_admin.pictures_pending()
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select count(*)::integer from (select 1 from companion_private.pictures_waiting limit 100) q
$function$
;
-- called by: companion_admin, companion_support
