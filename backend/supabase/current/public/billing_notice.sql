CREATE OR REPLACE FUNCTION public.billing_notice(p_event jsonb, p_purchase jsonb DEFAULT NULL::jsonb, p_membership jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare e companion_private.billing_events%rowtype; v_status text := 'IGNORED';
begin
  insert into companion_private.billing_events(store, event_id, kind, transaction_id, product, result, signed_at)
    values (p_event->>'store', p_event->>'id', p_event->>'kind', p_purchase->>'transactionId', p_purchase->>'product', 'NEW', (p_event->>'signedAt')::timestamptz)
    on conflict (store, event_id) do nothing;
  select * into e from companion_private.billing_events where store = p_event->>'store' and event_id = p_event->>'id' for update;
  if e.result not in ('NEW', 'NOT_READY') then return jsonb_build_object('status', e.result); end if;
  if p_purchase is not null then
    v_status := companion_private.billing_record(p_purchase, null)->>'status';
    if p_membership is not null and v_status <> 'NOT_READY' then
      -- The plan they are on now: the charge the notice is about may be one of an older plan.
      perform companion_private.billing_membership(b.store, b.environment, b.chain_id, coalesce((select g.code from companion_private.billing_products g
            where g.code = p_membership->>'product' and g.kind = 'MEMBERSHIP'), b.product), b.owner_id, p_membership->>'state', b.purchased_at,
          (p_membership->>'expiresAt')::timestamptz, (p_membership->>'graceUntil')::timestamptz, (p_membership->>'autoRenew')::boolean,
          (p_event->>'signedAt')::timestamptz, true)
        from companion_private.billing_purchases b
        where b.store = p_purchase->>'store' and b.environment = p_purchase->>'environment' and b.transaction_id = p_purchase->>'transactionId';
    end if;
  end if;
  update companion_private.billing_events set result = v_status, received_at = now() where store = e.store and event_id = e.event_id;
  return jsonb_build_object('status', v_status);
end $function$
;
-- called by: companion_api
