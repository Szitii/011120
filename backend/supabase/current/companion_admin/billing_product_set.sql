CREATE OR REPLACE FUNCTION companion_admin.billing_product_set(p_code text, p_kind text, p_credits bigint, p_plan text, p_on_sale boolean, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare g companion_private.billing_products%rowtype;
begin
  if p_plan is not null and not exists(select 1 from companion_private.billing_plans where code = p_plan) then
    raise exception using errcode='22023', message='plan not found';
  end if;
  select * into g from companion_private.billing_products where code = p_code for update;
  if found and g.kind <> p_kind and exists(select 1 from companion_private.billing_purchases where product = p_code) then
    raise exception using errcode='55000', message='product already sold';
  end if;
  insert into companion_private.billing_products(code, kind, credits, plan, on_sale) values (p_code, p_kind, p_credits, p_plan, p_on_sale)
    on conflict (code) do update set kind = excluded.kind, credits = excluded.credits, plan = excluded.plan, on_sale = excluded.on_sale, updated_at = now();
  perform companion_private.admin_note('BILLING_PRODUCT', 'BILLING_PRODUCT', p_code, null, p_reason, jsonb_build_object(
    'kind', p_kind, 'credits', p_credits, 'plan', p_plan, 'onSale', p_on_sale,
    'before', case when g.code is not null then jsonb_build_object('kind', g.kind, 'credits', g.credits, 'plan', g.plan, 'onSale', g.on_sale) end));
end $function$
;
-- called by: companion_admin
