CREATE OR REPLACE FUNCTION public.media_own(p_name text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(p_name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}[.](jpg|png|webp)$'
    and exists(select 1 from public.community_actors v join public.owners o on o.id = v.owner_id
      where v.id::text = split_part(p_name, '/', 1) and o.auth_user_id = (select auth.uid())), false)
$function$
;
-- called by: companion_api
