CREATE OR REPLACE FUNCTION companion_admin.badge_grant(p_companion uuid, p_badge text, p_grant boolean, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid;
begin
  if not companion_private.admin_supervisor() then raise exception using errcode='42501', message='only a supervisor decides'; end if;
  if not exists(select 1 from companion_private.badges where id = p_badge and metric = 'MANUAL') then
    raise exception using errcode='P0001', message='badge not found';
  end if;
  select owner_id into o from public.companions where id = p_companion and status <> 'DELETED';
  if o is null then raise exception using errcode='P0001', message='companion not found'; end if;
  if p_grant then
    insert into companion_private.companion_badges(companion_id, badge_id, granted_by) values (p_companion, p_badge, session_user)
      on conflict do nothing;
  else
    delete from companion_private.companion_badges where companion_id = p_companion and badge_id = p_badge;
  end if;
  if not found then raise exception using errcode='55000', message='badge already in that state'; end if;
  perform companion_private.admin_note(case when p_grant then 'BADGE_GRANT' else 'BADGE_REVOKE' end, 'COMPANION', p_companion::text, o, p_reason,
    jsonb_build_object('badge', p_badge));
end $function$
;
-- called by: companion_admin
