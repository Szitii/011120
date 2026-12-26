CREATE OR REPLACE FUNCTION public.owner_legal_gate(p_versions jsonb)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select companion_private.feature_on('LEGAL_REQUIRED') and exists(select 1 from public.owners o, jsonb_each_text(p_versions) v
    where o.auth_user_id = (select auth.uid()) and o.status = 'ACTIVE'
      and not exists(select 1 from companion_private.legal_acceptances a
        where a.owner_id = o.id and a.document = v.key and a.version >= v.value::integer))
$function$
;
-- called by: companion_api
