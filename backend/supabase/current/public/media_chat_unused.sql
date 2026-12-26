CREATE OR REPLACE FUNCTION public.media_chat_unused(p_name text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select public.media_is_chat(p_name) and not exists(select 1 from companion_private.chat_images i where i.object_name = p_name)
$function$
;
-- called by: authenticated
