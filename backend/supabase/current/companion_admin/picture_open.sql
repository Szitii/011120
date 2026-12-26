CREATE OR REPLACE FUNCTION companion_admin.picture_open(p_name text, p_viewer uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_viewer is null or not exists(select 1 from auth.users u where u.id = p_viewer)
      or exists(select 1 from public.owners o where o.auth_user_id = p_viewer) then
    raise exception using errcode='22023', message='the image reviewer must be a sign-in that is no account in the app';
  end if;
  if not exists(select 1 from companion_private.public_pictures x where x.object_name = p_name)
      and not exists(select 1 from companion_private.picture_reviews r where r.object_name = p_name and r.outcome = 'REMOVED'
        and not companion_private.data_hidden(r.owner_id) and (companion_private.data_level() <> 'NONE'
          or not exists(select 1 from public.companions c where c.id = r.companion_id and c.status = 'DELETED'))) then
    raise exception using errcode='P0001', message='image not found';
  end if;
  delete from companion_private.media_review_grants where expires_at < now() - interval '90 days';
  insert into companion_private.media_review_grants(object_name, viewer, expires_at) values (p_name, p_viewer, now() + interval '10 minutes');
  return jsonb_build_object('path', p_name);
end $function$
;
-- called by: companion_admin, companion_support
