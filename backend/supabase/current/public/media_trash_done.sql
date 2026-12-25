CREATE OR REPLACE FUNCTION public.media_trash_done(p_names text[])
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with gone as (delete from companion_private.media_trash t where t.object_name = any(p_names)
    and not exists(select 1 from storage.objects f where f.bucket_id = 'media' and f.name = t.object_name) returning 1)
  select count(*)::integer from gone
$function$
;
-- called by: companion_api
