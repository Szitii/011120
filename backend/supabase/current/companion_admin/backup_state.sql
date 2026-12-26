CREATE OR REPLACE FUNCTION companion_admin.backup_state()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('lastAt', (select max(b.at) from companion_private.backup_runs b),
    'since', (select m.applied_at from companion_private.schema_migrations m where m.name = '202612250154_sign_in_and_push_sessions'))
$function$
;
-- called by: companion_admin
