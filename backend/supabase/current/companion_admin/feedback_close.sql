CREATE OR REPLACE FUNCTION companion_admin.feedback_close(p_feedback uuid, p_close boolean, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare f companion_private.feedback%rowtype;
begin
  select * into f from companion_private.feedback where id = p_feedback for update;
  if not found then raise exception using errcode='P0001', message='feedback not found'; end if;
  if (f.status = 'CLOSED') = p_close then raise exception using errcode='55000', message='feedback already in that state'; end if;
  update companion_private.feedback set status = case when p_close then 'CLOSED' else 'OPEN' end where id = f.id;
  perform companion_private.admin_note(case when p_close then 'FEEDBACK_CLOSE' else 'FEEDBACK_REOPEN' end, 'FEEDBACK', f.id::text,
    f.owner_id, p_reason);
end $function$
;
-- called by: companion_admin, companion_support
