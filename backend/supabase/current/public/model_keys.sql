CREATE OR REPLACE FUNCTION public.model_keys(p_box text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_before text;
begin
  select b.public_key into v_before from companion_private.model_key_box b for update;
  if v_before is distinct from p_box then
    insert into companion_private.model_key_box as b (public_key) values (p_box)
      on conflict (one) do update set public_key = excluded.public_key, updated_at = now();
    insert into companion_private.admin_log(action, target_type, target_id, reason, detail)
      values ('MODEL_KEY_BOX', 'MODEL_KEY', 'box', 'API 服务器登记了它的加密公钥', jsonb_build_object('before', v_before, 'now', p_box));
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('name', k.name, 'sealed', k.sealed) order by k.name)
    from companion_private.model_keys k where k.sealed is not null), '[]');
end $function$
;
-- called by: companion_api
