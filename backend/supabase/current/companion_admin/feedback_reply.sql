CREATE OR REPLACE FUNCTION companion_admin.feedback_reply(p_feedback uuid, p_body text, p_close boolean, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_body text := companion_private.feedback_body(p_body); f companion_private.feedback%rowtype;
begin
  select * into f from companion_private.feedback where id = p_feedback for update;
  if not found then raise exception using errcode='P0001', message='feedback not found'; end if;
  insert into companion_private.feedback_messages(feedback_id, author, operator, body) values (f.id, 'TEAM', session_user, v_body);
  update companion_private.feedback set updated_at = now(), status = case when p_close then 'CLOSED' else 'OPEN' end where id = f.id;
  perform companion_private.admin_note('FEEDBACK_REPLY', 'FEEDBACK', f.id::text, f.owner_id, p_reason,
    jsonb_build_object('body', v_body, 'closed', coalesce(p_close, false)));
end $function$
;
-- called by: companion_admin, companion_support
