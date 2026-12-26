CREATE OR REPLACE FUNCTION public.connection_secret(p_companion uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.owned_companion(p_companion);
begin
  return (select jsonb_build_object('kind', x.kind, 'provider', x.provider, 'baseUrl', x.base_url, 'model', x.model,
      'name', x.name, 'secret', x.secret)
    from companion_private.companion_connections x where x.companion_id = c);
end $function$
;
-- called by: companion_api
