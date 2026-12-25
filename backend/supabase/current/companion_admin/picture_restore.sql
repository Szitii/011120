CREATE OR REPLACE FUNCTION companion_admin.picture_restore(p_name text, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r companion_private.picture_reviews%rowtype;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('picture:' || p_name, 0));
  select * into r from companion_private.picture_reviews where object_name = p_name and outcome = 'REMOVED' for update;
  if not found or companion_private.data_hidden(r.owner_id) or exists(select 1 from public.companions c where c.id = r.companion_id and c.status = 'DELETED')
      or (r.post_id is null and not exists(select 1 from storage.objects f where f.bucket_id = 'media' and f.name = p_name)) then
    raise exception using errcode='P0001', message='image not found';
  end if;
  update companion_private.picture_reviews set outcome = 'FINE', reviewed_by = session_user, reviewed_at = now() where object_name = p_name;
  if r.post_id is not null then
    update companion_private.post_media set review_status = 'VISIBLE' where object_name = p_name;
  elsif r.companion_id is not null then
    update public.companions set avatar = 'upload:' || substr(p_name, 8), updated_at = now() where id = r.companion_id and avatar is null;
  else
    update public.owners set avatar_url = 'upload:' || substr(p_name, 8) where id = r.owner_id and avatar_url is null;
  end if;
  perform companion_private.admin_note('RESTORE_IMAGE', 'IMAGE', p_name, r.owner_id, p_reason,
    jsonb_strip_nulls(jsonb_build_object('post', r.post_id, 'companion', r.companion_id)));
  return jsonb_build_object('outcome', 'FINE');
end $function$
;
-- called by: companion_admin, companion_support
