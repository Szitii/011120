CREATE OR REPLACE FUNCTION companion_admin.support_message(p_owner uuid, p_body text, p_reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_body text := companion_private.feedback_body(p_body); f uuid;
begin
  if not exists(select 1 from public.owners where id = p_owner and status <> 'DELETED') then
    raise exception using errcode='P0001', message='owner not found';
  end if;
  f := companion_private.support_of(p_owner);
  perform 1 from companion_private.feedback where id = f for update;
  insert into companion_private.feedback_messages(feedback_id, author, operator, body) values (f, 'TEAM', session_user, v_body);
  update companion_private.feedback set updated_at = now() where id = f;
  perform companion_private.admin_note('SUPPORT_MESSAGE', 'FEEDBACK', f::text, p_owner, p_reason, jsonb_build_object('body', v_body));
  return f;
end $function$
;
-- called by: companion_admin, companion_support
