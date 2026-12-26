CREATE OR REPLACE FUNCTION companion_admin.funnel(p_without uuid[] DEFAULT '{}'::uuid[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select companion_private.funnel_at(now(), p_without)
$function$
;
-- called by: companion_admin
