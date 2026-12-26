CREATE OR REPLACE FUNCTION public.media_avatar_unused(p_name text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select public.media_is_avatar(p_name)
    and not exists(select 1 from public.owners o where o.avatar_url = 'upload:' || substr(p_name, 8))
    and not exists(select 1 from public.companions c where c.avatar = 'upload:' || substr(p_name, 8))
$function$
;
-- called by: authenticated
