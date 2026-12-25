CREATE OR REPLACE FUNCTION public.media_review_can_read(p_name text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists(select 1 from companion_private.media_review_grants g
    where g.object_name = p_name and g.viewer = (select auth.uid()) and g.expires_at > now())
$function$
;
-- called by: authenticated
