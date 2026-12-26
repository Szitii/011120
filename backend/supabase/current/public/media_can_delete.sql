CREATE OR REPLACE FUNCTION public.media_can_delete(p_name text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select public.media_own(p_name) and not exists(
    select 1 from companion_private.post_media m join public.community_posts p on p.id = m.post_id
    where m.object_name = p_name and (p.deleted_at is null or p.body = companion_private.admin_removed_text()))
  and not exists(select 1 from companion_private.report_media h where h.object_name = p_name and h.held_until > now())
$function$
;
-- called by: authenticated
