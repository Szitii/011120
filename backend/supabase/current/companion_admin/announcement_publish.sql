CREATE OR REPLACE FUNCTION companion_admin.announcement_publish(p_body text, p_ends_at timestamp with time zone, p_reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_body text := companion_private.feedback_body(p_body); a uuid;
begin
  if not companion_private.admin_supervisor() then raise exception using errcode='42501', message='only a supervisor publishes'; end if;
  if p_ends_at is not null and p_ends_at <= now() then raise exception using errcode='22023', message='announcement already over'; end if;
  insert into companion_private.announcements(body, ends_at) values (v_body, p_ends_at) returning id into a;
  perform companion_private.admin_note('ANNOUNCE', 'ANNOUNCEMENT', a::text, null, p_reason,
    jsonb_build_object('body', v_body, 'endsAt', p_ends_at));
  return a;
end $function$
;
-- called by: companion_admin
