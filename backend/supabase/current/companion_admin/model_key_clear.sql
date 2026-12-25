CREATE OR REPLACE FUNCTION companion_admin.model_key_clear(p_name text, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_before text;
begin
  select k.tail into v_before from companion_private.model_keys k where k.name = p_name and k.sealed is not null for update;
  if v_before is null then raise exception using errcode='P0001', message='model key not set'; end if;
  update companion_private.model_keys k set sealed = null, tail = null, set_at = null, set_by = null where k.name = p_name;
  perform companion_private.admin_note('MODEL_KEY_CLEAR', 'MODEL_KEY', p_name, null, p_reason, jsonb_build_object('before', v_before));
end $function$
;
-- called by: companion_admin
