CREATE OR REPLACE FUNCTION companion_private.admin_undo_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_by text;
begin
  if companion_private.admin_supervisor() then return new; end if;
  select l.operator into v_by from companion_private.admin_log l
    where l.target_type = new.target_type and l.target_id = new.target_id
      and l.action = case new.action when 'RESTORE_OWNER' then 'SUSPEND_OWNER' when 'RESTORE_TWIN' then 'SUSPEND_TWIN'
        else 'REMOVE_' || substr(new.action, 9) end
    order by l.id desc limit 1;
  if v_by is not null and (pg_catalog.to_regrole(v_by) is null or pg_catalog.pg_has_role(v_by, 'companion_admin', 'MEMBER')) then
    raise exception using errcode='42501', message='only a supervisor can undo this';
  end if;
  return new;
end $function$
;
-- called by: nobody but other functions
