CREATE OR REPLACE FUNCTION companion_private.covenant_json(p_owner uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('version', v.version, 'body', v.body, 'publishedAt', v.created_at,
    'acceptedVersion', a.version, 'acceptedAt', a.accepted_at)
  from (select * from companion_private.covenant_versions order by version desc limit 1) v
  left join lateral (select x.version, x.accepted_at from companion_private.covenant_acceptances x
    where x.owner_id = p_owner order by x.version desc limit 1) a on true
$function$
;
-- called by: nobody but other functions
