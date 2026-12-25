CREATE OR REPLACE FUNCTION companion_admin.billing_policy_set(p_sales boolean, p_credit_daily_cost_minor bigint, p_background_paid boolean, p_late_hours integer, p_test_owners uuid[], p_refunds_to_show integer, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_before jsonb;
begin
  select to_jsonb(r) - '{singleton,updated_at}'::text[] into v_before from companion_private.billing_policy r for update;
  if exists(select 1 from unnest(p_test_owners) t(id) where not exists(select 1 from public.owners o where o.id = t.id)) then
    raise exception using errcode='P0001', message='owner not found';
  end if;
  update companion_private.billing_policy set sales = p_sales, credit_daily_cost_minor = p_credit_daily_cost_minor, background_paid = p_background_paid,
    late_hours = p_late_hours, test_owners = p_test_owners, refunds_to_show = p_refunds_to_show, updated_at = now();
  perform companion_private.admin_note('BILLING_POLICY', 'BILLING_POLICY', 'policy', null, p_reason,
    (select to_jsonb(r) - '{singleton,updated_at}'::text[] from companion_private.billing_policy r) || jsonb_build_object('before', v_before));
end $function$
;
-- called by: companion_admin
