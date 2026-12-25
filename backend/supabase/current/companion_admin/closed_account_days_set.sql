CREATE OR REPLACE FUNCTION companion_admin.closed_account_days_set(p_days integer, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_before integer;
begin
  perform companion_private.data_need('CLEAR');
  if p_days is null or p_days not between 1 and 3650 then raise exception using errcode='22023', message='invalid number of days'; end if;
  select keep_days into v_before from companion_private.closed_account_policy for update;
  update companion_private.closed_account_policy set keep_days = p_days, updated_at = now();
  perform companion_private.admin_note('CLOSED_ACCOUNT_DAYS', 'CLOSED_ACCOUNTS', 'keep_days', null, p_reason,
    jsonb_build_object('before', v_before, 'days', p_days));
end $function$
;
-- called by: companion_admin, companion_support
