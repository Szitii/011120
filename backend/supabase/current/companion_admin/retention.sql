CREATE OR REPLACE FUNCTION companion_admin.retention()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select companion_private.retention_at(now())
$function$
;
-- called by: companion_admin
