CREATE OR REPLACE FUNCTION public.secret_get(p_companion uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('phrase', s.phrase, 'meaning', s.meaning, 'updatedAt', s.updated_at)
  from (select companion_private.owned_companion(p_companion) as c) x
  left join companion_private.companion_secrets s on s.companion_id = x.c
$function$
;
-- called by: companion_api
