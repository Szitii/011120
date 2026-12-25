CREATE OR REPLACE FUNCTION public.own_voice_forgotten(p_id text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  delete from companion_private.owner_voices where id = p_id and owner_id = companion_private.chat_owner() and status = 'REMOVED'
$function$
;
-- called by: companion_api
