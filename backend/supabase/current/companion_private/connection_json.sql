CREATE OR REPLACE FUNCTION companion_private.connection_json(p_companion uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((select jsonb_build_object('kind', c.kind, 'provider', c.provider, 'baseUrl', c.base_url, 'model', c.model,
      'name', c.name, 'keyHint', nullif(c.secret_hint, ''), 'connectedAt', c.updated_at)
    from companion_private.companion_connections c where c.companion_id = p_companion),
    jsonb_build_object('kind', 'PLATFORM', 'provider', null, 'baseUrl', null, 'model', null, 'name', null,
      'keyHint', null, 'connectedAt', null))
$function$
;
-- called by: nobody but other functions
