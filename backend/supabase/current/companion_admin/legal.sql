CREATE OR REPLACE FUNCTION companion_admin.legal(p_versions jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('required', companion_private.feature_on('LEGAL_REQUIRED'),
    'owners', (select count(*) from public.owners where status = 'ACTIVE'),
    'accepted', coalesce((select jsonb_object_agg(v.key, (select count(distinct a.owner_id)
        from companion_private.legal_acceptances a join public.owners o on o.id = a.owner_id and o.status = 'ACTIVE'
        where a.document = v.key and a.version >= v.value::integer)) from jsonb_each_text(p_versions) v), '{}'))
$function$
;
-- called by: companion_admin
