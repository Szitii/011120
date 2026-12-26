CREATE OR REPLACE FUNCTION public.media_avatar_kept(p_name text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists(select 1 from companion_private.picture_reviews r join public.companions c on c.id = r.companion_id and c.status = 'DELETED'
      where r.object_name = p_name and r.post_id is null and r.outcome = 'REMOVED')
    and not exists(select 1 from companion_private.media_trash t where t.object_name = p_name)
$function$
;
-- called by: authenticated
