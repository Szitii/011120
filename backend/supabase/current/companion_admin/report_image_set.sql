CREATE OR REPLACE FUNCTION companion_admin.report_image_set(p_report uuid, p_position integer, p_visible boolean, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_path text; v_status text; v_post uuid; v_owner uuid;
begin
  perform companion_private.admin_reason(p_reason);
  if p_visible is null then raise exception using errcode='22023', message='visible must be true or false'; end if;
  select h.object_name, m.review_status, m.post_id, a.owner_id into v_path, v_status, v_post, v_owner
    from companion_private.report_media h
    join companion_private.post_media m on m.object_name = h.object_name
    join public.community_posts p on p.id = m.post_id
    join public.community_actors a on a.id = p.actor_id
    where h.report_id = p_report and h.position = p_position and h.held_until > now()
    for update of m;
  if not found then raise exception using errcode='P0001', message='image not found'; end if;
  if (v_status = 'VISIBLE') = p_visible then raise exception using errcode='55000', message='image already in that state'; end if;
  update companion_private.post_media set review_status = case when p_visible then 'VISIBLE' else 'REMOVED' end where object_name = v_path;
  perform companion_private.admin_note(case when p_visible then 'RESTORE_IMAGE' else 'REMOVE_IMAGE' end, 'IMAGE', v_path,
    v_owner, p_reason, jsonb_build_object('post', v_post, 'report', p_report, 'position', p_position));
  return jsonb_build_object('status', case when p_visible then 'VISIBLE' else 'REMOVED' end);
end $function$
;
-- called by: companion_admin, companion_support
