CREATE OR REPLACE FUNCTION companion_admin.setting_begin(p_seen bigint, p_target_type text, p_target_id text DEFAULT NULL::text, p_action text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_by text;
begin
  if p_seen is null or p_target_type is null then raise exception using errcode='22023', message='invalid setting'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('companion_admin.settings', 0));
  select operator into v_by from companion_private.admin_log
    where target_type = p_target_type and (p_target_id is null or target_id = p_target_id) and id > p_seen
      and (p_action is null or action = p_action)
    order by id desc limit 1;
  if found then raise exception using errcode='55000', message='setting changed by ' || v_by; end if;
end $function$
;
-- called by: companion_admin, companion_support
