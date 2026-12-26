CREATE OR REPLACE FUNCTION companion_admin.settings_seen()
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended('companion_admin.settings', 0));
  return coalesce((select max(id) from companion_private.admin_log), 0);
end $function$
;
-- called by: companion_admin, companion_support
