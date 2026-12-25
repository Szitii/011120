CREATE OR REPLACE FUNCTION public.media_can_upload(p_name text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists(select 1 from public.owners o where o.auth_user_id = (select auth.uid()) and o.status = 'ACTIVE' and companion_private.owner_let_in(o.id))
  and (select count(*) filter (where f.created_at > now() - interval '1 day') < (select q.daily_files from companion_private.chat_quota q)
      and coalesce(sum(coalesce((f.metadata->>'size')::bigint, 1048576)), 0) < (select q.stored_bytes from companion_private.chat_quota q)
    from storage.objects f where f.bucket_id = 'media' and f.owner_id::text = (select auth.uid())::text)
  and ((public.media_own(p_name)
    and split_part(p_name, '/', 1) in (select v.id::text from companion_private.media_actors() v(id))
    and not exists(select 1 from companion_private.post_media m where m.object_name = p_name)
    and (select count(*) from companion_private.media_actors() v(id) join storage.objects f
      on f.bucket_id = 'media' and f.name like v.id::text || '/%' where f.created_at > now() - interval '1 hour') < 60
    and (select count(*) from companion_private.media_actors() v(id) join storage.objects f
      on f.bucket_id = 'media' and f.name like v.id::text || '/%' where f.created_at > now() - interval '1 day'
        and not exists(select 1 from companion_private.post_media m where m.object_name = f.name)) < 40)
  or (public.media_avatar_unused(p_name)
    and exists(select 1 from public.owners o where o.auth_user_id = (select auth.uid()) and o.status = 'ACTIVE')
    and (select count(*) filter (where not exists(select 1 from public.companions c where c.status = 'DELETED' and c.avatar = 'upload:' || substr(f.name, 8))
          and not public.media_avatar_kept(f.name)) < 30
        and count(*) filter (where f.created_at > now() - interval '1 hour') < 20
      from storage.objects f where f.bucket_id = 'media' and f.name like 'avatar/%' and f.created_at > now() - interval '1 day'
        and f.owner_id::text = (select auth.uid())::text))
  or (public.media_chat_unused(p_name)
    and exists(select 1 from public.owners o where o.auth_user_id = (select auth.uid()) and o.status = 'ACTIVE')
    and (select count(*) filter (where f.created_at > now() - interval '1 hour') < 60
        and count(*) filter (where not exists(select 1 from companion_private.chat_images i where i.object_name = f.name)) < 40
      from storage.objects f where f.bucket_id = 'media' and f.name like 'chat/%' and f.created_at > now() - interval '1 day'
        and f.owner_id::text = (select auth.uid())::text)))
$function$
;
-- called by: authenticated
