CREATE OR REPLACE FUNCTION companion_admin.model_switch_set(p_scope text, p_key text, p_enabled boolean, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_before boolean; v_reason text := companion_private.admin_reason(p_reason);
begin
  select enabled into v_before from companion_private.model_switches where scope = p_scope and key = p_key for update;
  insert into companion_private.model_switches(scope, key, enabled, note) values (p_scope, p_key, p_enabled, v_reason)
    on conflict (scope, key) do update set enabled = excluded.enabled, note = excluded.note, updated_at = now();
  perform companion_private.admin_note('MODEL_SWITCH', p_scope, p_key, null, p_reason,
    jsonb_build_object('enabled', p_enabled, 'before', v_before));
end $function$
;
-- called by: companion_admin
