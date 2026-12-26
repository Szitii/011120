CREATE OR REPLACE FUNCTION companion_admin.data_access_set(p_login text, p_level text, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_role oid; v_before text;
begin
  if not companion_private.data_controller() then raise exception using errcode='42501', message='only the controller decides'; end if;
  if p_level is null or p_level not in ('NONE', 'VIEW', 'CLEAR') then raise exception using errcode='22023', message='invalid level'; end if;
  select level into v_before from companion_private.data_access where login = p_login for update;
  if p_level = 'NONE' then
    delete from companion_private.data_access where login = p_login;
    if not found then raise exception using errcode='55000', message='was not let in'; end if;
  else
    select r.oid into v_role from pg_catalog.pg_roles r where r.rolname = p_login and r.rolcanlogin
      and (pg_catalog.pg_has_role(r.oid, 'companion_admin', 'MEMBER') or pg_catalog.pg_has_role(r.oid, 'companion_support', 'MEMBER'));
    if v_role is null then raise exception using errcode='P0001', message='operator not found'; end if;
    if pg_catalog.pg_has_role(v_role, 'companion_controller', 'MEMBER') then raise exception using errcode='55000', message='is the controller'; end if;
    insert into companion_private.data_access(login, role_oid, level) values (p_login, v_role, p_level)
      on conflict (login) do update set role_oid = excluded.role_oid, level = excluded.level, granted_by = session_user, granted_at = now();
  end if;
  perform companion_private.admin_note('DATA_ACCESS', 'DATA_ACCESS', p_login, null, p_reason,
    jsonb_build_object('before', coalesce(v_before, 'NONE'), 'level', p_level));
end $function$
;
-- called by: companion_admin
