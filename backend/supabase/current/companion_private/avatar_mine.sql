CREATE OR REPLACE FUNCTION companion_private.avatar_mine(p_avatar text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p_avatar is null or p_avatar like 'preset:%' or (exists(select 1 from storage.objects f
    where f.bucket_id = 'media' and f.name = 'avatar/' || substr(p_avatar, 8)
      and f.owner_id::text = (select auth.uid())::text)
    and not exists(select 1 from companion_private.picture_reviews r
      where r.object_name = 'avatar/' || substr(p_avatar, 8) and r.outcome = 'REMOVED'))
$function$
;
-- called by: nobody but other functions
