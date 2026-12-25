CREATE OR REPLACE FUNCTION public.persona_get(p_companion uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.owned_companion(p_companion);
begin
  return (select jsonb_build_object('companionId', x.id, 'displayName', i.display_name, 'version', i.version,
      'document', i.identity_document, 'updatedAt', i.created_at)
    from public.companions x join public.companion_identities i on i.id = x.current_identity_version_id
    where x.id = c);
end $function$
;
-- called by: companion_api
