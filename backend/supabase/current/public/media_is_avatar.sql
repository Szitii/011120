CREATE OR REPLACE FUNCTION public.media_is_avatar(p_name text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select coalesce(p_name ~ '^avatar/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}[.](jpg|png|webp)$', false)
$function$
;
-- called by: authenticated
