CREATE OR REPLACE FUNCTION companion_private.legal_json(p_owner uuid, p_versions jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('required', companion_private.feature_on('LEGAL_REQUIRED'),
    'documents', coalesce((select jsonb_agg(jsonb_build_object('key', v.key, 'version', v.value::integer,
        'acceptedVersion', a.version, 'acceptedAt', a.accepted_at) order by v.n)
      from (select key, value, row_number() over (order by array_position(array['TERMS', 'PRIVACY', 'SENSITIVE_DATA'], key)) as n
        from jsonb_each_text(p_versions)) v
      left join lateral (select x.version, x.accepted_at from companion_private.legal_acceptances x
        where x.owner_id = p_owner and x.document = v.key order by x.version desc limit 1) a on true), '[]'))
$function$
;
-- called by: nobody but other functions
