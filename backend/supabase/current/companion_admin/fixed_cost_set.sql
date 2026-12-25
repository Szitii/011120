CREATE OR REPLACE FUNCTION companion_admin.fixed_cost_set(p_item text, p_cents bigint, p_note text, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare f companion_private.fixed_costs%rowtype; v_item text := btrim(coalesce(p_item, ''));
begin
  select * into f from companion_private.fixed_costs where item = v_item for update;
  if p_cents is null then
    if not found then raise exception using errcode='P0001', message='fixed cost not found'; end if;
    delete from companion_private.fixed_costs where item = v_item;
  else
    insert into companion_private.fixed_costs(item, cents_per_month, note) values (v_item, p_cents, nullif(btrim(p_note), ''))
      on conflict (item) do update set cents_per_month = excluded.cents_per_month, note = excluded.note, updated_at = now();
  end if;
  perform companion_private.admin_note('FIXED_COST', 'FIXED_COST', v_item, null, p_reason, jsonb_build_object(
    'cents', p_cents, 'note', p_note, 'before', case when f.item is null then null else f.cents_per_month end));
end $function$
;
-- called by: companion_admin
