CREATE OR REPLACE FUNCTION companion_admin.covenant()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('owners', (select count(*) from public.owners where status = 'ACTIVE'),
    'versions', coalesce((select jsonb_agg(jsonb_build_object('version', v.version, 'body', v.body, 'createdAt', v.created_at,
      'operator', v.operator, 'accepted', (select count(*) from companion_private.covenant_acceptances a where a.version = v.version))
      order by v.version desc) from companion_private.covenant_versions v), '[]'))
$function$
;
-- called by: companion_admin
