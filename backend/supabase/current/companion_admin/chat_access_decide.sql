CREATE OR REPLACE FUNCTION companion_admin.chat_access_decide(p_request uuid, p_approve boolean, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r companion_private.chat_access_requests%rowtype; v_reason text := companion_private.admin_reason(p_reason);
begin
  if not companion_private.admin_supervisor() then raise exception using errcode='42501', message='only a supervisor decides'; end if;
  if p_approve is null then raise exception using errcode='22023', message='approve must be true or false'; end if;
  select * into r from companion_private.chat_access_requests where id = p_request for update;
  if not found then raise exception using errcode='P0001', message='request not found'; end if;
  if companion_private.data_hidden(r.owner_id) then raise exception using errcode='42501', message='data access not granted'; end if;
  if r.status <> 'PENDING' then raise exception using errcode='55000', message='request already decided'; end if;
  update companion_private.chat_access_requests set status = case when p_approve then 'APPROVED' else 'REJECTED' end,
      decided_by = session_user, decision_note = v_reason, decided_at = now(),
      expires_at = case when p_approve then now() + make_interval(hours => (select chat_access_hours from companion_private.support_limits)) end
    where id = r.id returning * into r;
  perform companion_private.admin_note(case when p_approve then 'APPROVE_CHAT_ACCESS' else 'REJECT_CHAT_ACCESS' end, 'CHAT', r.chat_id::text,
    r.owner_id, v_reason, jsonb_build_object('request', r.id, 'requestedBy', r.requested_by));
  return companion_private.chat_access_json(r);
end $function$
;
-- called by: companion_admin
