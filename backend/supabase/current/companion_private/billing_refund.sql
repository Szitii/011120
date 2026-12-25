CREATE OR REPLACE FUNCTION companion_private.billing_refund(p_purchase uuid, p_milli integer, p_signed timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare b companion_private.billing_purchases%rowtype; w companion_private.wallets%rowtype; v_test boolean; more bigint; v_have bigint; v_owed bigint;
begin
  select * into b from companion_private.billing_purchases where id = p_purchase for update;
  if not found or b.refund_signed_at >= p_signed then return; end if;
  -- The new time is kept also when the share is the same: an older word that comes late lies before it.
  update companion_private.billing_purchases set refund_milli = p_milli, refund_signed_at = p_signed,
    refund_changes = refund_changes + (p_milli <> b.refund_milli)::integer where id = b.id;
  more := b.credits * p_milli / 100000 - b.credits * b.refund_milli / 100000;
  if more = 0 or b.granted_at is null then return; end if;
  w := companion_private.wallet_for(b.owner_id);
  v_test := b.environment = 'SANDBOX'; -- given as a gift, so taken back as one
  v_have := case when v_test then w.free_credits else w.paid_credits end;
  -- Taken: from what is left, and the rest is owed. Given back: what is owed first.
  v_owed := case when more > 0 then more - least(more, v_have) else -least(-more, w.owed_credits) end;
  perform companion_private.wallet_book(b.owner_id, 'REFUND', b.id || ':' || (b.refund_changes + 1),
    case when v_test then v_owed - more else 0 end, case when v_test then 0 else v_owed - more end, p_owed => v_owed);
end $function$
;
-- called by: nobody but other functions
