CREATE OR REPLACE FUNCTION companion_admin.report_image_open(p_report uuid, p_position integer, p_viewer uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_path text;
begin
  if p_viewer is null or not exists(select 1 from auth.users u where u.id = p_viewer)
      or exists(select 1 from public.owners o where o.auth_user_id = p_viewer) then
    raise exception using errcode='22023', message='the image reviewer must be a sign-in that is no account in the app';
  end if;
  select h.object_name into v_path from companion_private.report_media h
    where h.report_id = p_report and h.position = p_position and h.held_until > now();
  if not found then raise exception using errcode='P0001', message='image not found'; end if;
  delete from companion_private.media_review_grants where expires_at < now() - interval '90 days';
  insert into companion_private.media_review_grants(object_name, viewer, report_id, expires_at)
    values (v_path, p_viewer, p_report, now() + interval '10 minutes');
  return jsonb_build_object('path', v_path);
end $function$
;
-- called by: companion_admin, companion_support
