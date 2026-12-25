CREATE OR REPLACE FUNCTION companion_admin.announcement_withdraw(p_announcement uuid, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not companion_private.admin_supervisor() then raise exception using errcode='42501', message='only a supervisor withdraws'; end if;
  update companion_private.announcements set withdrawn_at = now(), withdrawn_by = session_user
    where id = p_announcement and withdrawn_at is null;
  if not found then raise exception using errcode='P0001', message='announcement not found'; end if;
  perform companion_private.admin_note('ANNOUNCE_WITHDRAW', 'ANNOUNCEMENT', p_announcement::text, null, p_reason);
end $function$
;
-- called by: companion_admin
