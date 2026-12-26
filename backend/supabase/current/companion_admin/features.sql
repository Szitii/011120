CREATE OR REPLACE FUNCTION companion_admin.features()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('key', key, 'enabled', enabled, 'updatedAt', updated_at) order by key), '[]')
  from companion_private.feature_switches
$function$
;
-- called by: companion_admin
