CREATE OR REPLACE FUNCTION companion_admin.model_key_set(p_name text, p_sealed text, p_tail text, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_before text;
begin
  if p_name is null or p_name !~ '^[A-Z][A-Z0-9_]{0,99}$' or p_sealed is null or p_tail is null then
    raise exception using errcode='22023', message='invalid model key';
  end if;
  select k.tail into v_before from companion_private.model_keys k where k.name = p_name for update;
  insert into companion_private.model_keys as k (name, sealed, tail, set_at, set_by) values (p_name, p_sealed, p_tail, now(), session_user)
    on conflict (name) do update set sealed = excluded.sealed, tail = excluded.tail, set_at = excluded.set_at, set_by = excluded.set_by;
  perform companion_private.admin_note('MODEL_KEY_SET', 'MODEL_KEY', p_name, null, p_reason, jsonb_build_object('tail', p_tail, 'before', v_before));
end $function$
;
-- called by: companion_admin
