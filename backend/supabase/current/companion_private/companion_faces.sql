CREATE OR REPLACE FUNCTION companion_private.companion_faces(p_companion uuid)
 RETURNS SETOF text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select 'avatar/' || substr(c.avatar, 8) from public.companions c where c.id = p_companion and c.avatar like 'upload:%'
  union
  select r.object_name from companion_private.picture_reviews r join storage.objects f on f.bucket_id = 'media' and f.name = r.object_name
    where r.companion_id = p_companion and r.post_id is null and r.outcome = 'REMOVED'
      and not exists(select 1 from companion_private.media_trash t where t.object_name = r.object_name)
      and not exists(select 1 from public.companions w where w.id <> p_companion and w.avatar = 'upload:' || substr(r.object_name, 8))
$function$
;
-- called by: nobody but other functions
