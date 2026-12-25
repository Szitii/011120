CREATE OR REPLACE FUNCTION public.media_trash_open(p_name text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists(select 1 from companion_private.media_trash t
    where t.object_name = p_name and t.opened_to = (select auth.uid()) and t.opened_until > now())
$function$
;
-- called by: authenticated
