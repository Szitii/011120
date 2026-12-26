CREATE OR REPLACE FUNCTION companion_admin.chat_report_resolve(p_report uuid, p_resolution text, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r companion_private.chat_reports%rowtype; v_reason text := companion_private.admin_reason(p_reason);
begin
  if p_resolution is null or p_resolution not in ('NONE', 'HANDLED') then raise exception using errcode='22023', message='invalid resolution'; end if;
  select * into r from companion_private.chat_reports where id = p_report for update;
  if not found then raise exception using errcode='P0001', message='report not found'; end if;
  if r.status <> 'SUBMITTED' then raise exception using errcode='55000', message='report already reviewed by ' || r.reviewed_by; end if;
  update companion_private.chat_reports set status = 'REVIEWED', resolution = p_resolution, review_note = v_reason,
    reviewed_by = session_user, reviewed_at = now() where id = r.id;
  perform companion_private.admin_note('RESOLVE_CHAT_REPORT', 'CHAT_REPORT', r.id::text, r.owner_id, v_reason,
    jsonb_build_object('resolution', p_resolution));
  return jsonb_build_object('status', 'REVIEWED', 'resolution', p_resolution);
end $function$
;
-- called by: companion_admin, companion_support
