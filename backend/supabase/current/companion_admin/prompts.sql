CREATE OR REPLACE FUNCTION companion_admin.prompts()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_object_agg(key, jsonb_build_object('body', body, 'updatedAt', updated_at)), '{}')
  from companion_private.prompt_texts
$function$
;
-- called by: companion_admin
