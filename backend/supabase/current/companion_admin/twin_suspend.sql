CREATE OR REPLACE FUNCTION companion_admin.twin_suspend(p_twin uuid, p_suspend boolean, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare t public.social_twins%rowtype; v_to text;
begin
  if p_suspend is null then raise exception using errcode='22023', message='suspend must be true or false'; end if;
  select * into t from public.social_twins where id = p_twin for update;
  if not found then raise exception using errcode='P0001', message='social twin not found'; end if;
  if p_suspend = (t.status = 'SUSPENDED') then
    raise exception using errcode='55000', message=case when p_suspend then 'already suspended' else 'not suspended' end;
  end if;
  v_to := case when p_suspend then 'SUSPENDED' else coalesce((select detail->>'before' from companion_private.admin_log
    where action = 'SUSPEND_TWIN' and target_type = 'SOCIAL_TWIN' and target_id = t.id::text order by id desc limit 1), 'ACTIVE') end;
  update public.social_twins set status = v_to, updated_at = now() where id = t.id;
  perform companion_private.admin_note(case when p_suspend then 'SUSPEND_TWIN' else 'RESTORE_TWIN' end, 'SOCIAL_TWIN', t.id::text,
    t.owner_id, p_reason, jsonb_build_object('before', t.status));
  return jsonb_build_object('status', v_to);
end $function$
;
-- called by: companion_admin, companion_support
