CREATE OR REPLACE FUNCTION companion_private.billing_purchase_json(b companion_private.billing_purchases)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('store', b.store, 'test', b.environment = 'SANDBOX', 'transactionId', b.transaction_id, 'product', b.product,
    'quantity', b.quantity, 'credits', b.credits, 'purchasedAt', b.purchased_at, 'expiresAt', b.expires_at, 'refundedPercent', b.refund_milli / 1000.0)
$function$
;
-- called by: nobody but other functions
