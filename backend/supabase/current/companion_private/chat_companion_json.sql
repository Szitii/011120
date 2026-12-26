CREATE OR REPLACE FUNCTION companion_private.chat_companion_json(p_companion uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('companionId', c.id, 'displayName', i.display_name, 'avatar', c.avatar)
  from public.companions c join public.companion_identities i on i.id = c.current_identity_version_id
  where c.id = p_companion
$function$
;
-- called by: nobody but other functions
