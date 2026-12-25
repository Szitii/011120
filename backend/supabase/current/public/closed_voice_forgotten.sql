CREATE OR REPLACE FUNCTION public.closed_voice_forgotten(p_id text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  delete from companion_private.owner_voices v where v.id = p_id and companion_private.voice_to_forget(v)
$function$
;
-- called by: companion_api
