CREATE OR REPLACE FUNCTION public.media_trash_add(p_names text[])
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with kept as (insert into companion_private.media_trash(object_name) select f.name from storage.objects f
    where f.bucket_id = 'media' and f.name = any(p_names) and f.owner_id::text = (select auth.uid())::text
      and (public.media_chat_unused(f.name) or (public.media_avatar_unused(f.name) and not public.media_avatar_kept(f.name)))
    on conflict do nothing returning 1)
  select count(*)::integer from kept
$function$
;
-- called by: companion_api
