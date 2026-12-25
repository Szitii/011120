CREATE OR REPLACE FUNCTION companion_admin.feature_set(p_key text, p_enabled boolean, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_before boolean;
begin
  select enabled into v_before from companion_private.feature_switches where key = p_key for update;
  if not found then raise exception using errcode='22023', message='unknown feature'; end if;
  update companion_private.feature_switches set enabled = p_enabled, updated_at = now() where key = p_key;
  perform companion_private.admin_note('FEATURE_SWITCH', 'FEATURE', p_key, null, p_reason,
    jsonb_build_object('enabled', p_enabled, 'before', v_before));
end $function$
;
-- called by: companion_admin
