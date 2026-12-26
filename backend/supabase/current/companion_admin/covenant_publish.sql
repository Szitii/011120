CREATE OR REPLACE FUNCTION companion_admin.covenant_publish(p_body text, p_reason text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_body text := btrim(p_body); v integer;
begin
  if not companion_private.admin_supervisor() then raise exception using errcode='42501', message='only a supervisor publishes'; end if;
  if v_body is null or char_length(v_body) not between 1 and 20000 then raise exception using errcode='22023', message='invalid covenant'; end if;
  lock table companion_private.covenant_versions in exclusive mode;
  if v_body = (select body from companion_private.covenant_versions order by version desc limit 1) then
    raise exception using errcode='22023', message='covenant unchanged';
  end if;
  insert into companion_private.covenant_versions(version, body)
    values ((select max(version) + 1 from companion_private.covenant_versions), v_body) returning version into v;
  perform companion_private.admin_note('COVENANT_PUBLISH', 'COVENANT', v::text, null, p_reason, jsonb_build_object('body', v_body));
  return v;
end $function$
;
-- called by: companion_admin
