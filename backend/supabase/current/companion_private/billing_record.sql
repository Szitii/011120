CREATE OR REPLACE FUNCTION companion_private.billing_record(p jsonb, p_signed_in uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare g companion_private.billing_products%rowtype; b companion_private.billing_purchases%rowtype; v_status text;
  v_store text := p->>'store'; v_env text := p->>'environment'; v_tx text := p->>'transactionId'; v_chain text := p->>'chainId';
  v_expires timestamptz := (p->>'expiresAt')::timestamptz; v_revoked timestamptz := (p->>'revokedAt')::timestamptz;
  v_owner uuid := (p->>'accountToken')::uuid; v_note text := 'purchase:' || v_env || ':' || v_tx; v_credits bigint;
begin
  select * into g from companion_private.billing_products where code = p->>'product';
  if not found or g.kind is distinct from p->>'kind' or (g.kind = 'MEMBERSHIP') <> (v_expires is not null) then
    insert into companion_private.billing_events(store, event_id, kind, transaction_id, product, result, signed_at)
      values (v_store, v_note, 'PURCHASE', v_tx, p->>'product', 'NOT_READY', (p->>'signedAt')::timestamptz)
      on conflict (store, event_id) do update set product = excluded.product, received_at = now();
    return jsonb_build_object('status', 'NOT_READY', 'finish', false);
  end if;
  v_owner := coalesce(v_owner, (select x.owner_id from companion_private.billing_purchases x
    where x.store = v_store and x.environment = v_env and x.chain_id = v_chain and x.owner_id is not null order by x.purchased_at desc limit 1), p_signed_in);
  insert into companion_private.billing_purchases(owner_id, store, environment, transaction_id, chain_id, product, quantity, credits,
      price_milli, currency, storefront, purchased_at, expires_at)
    values (v_owner, v_store, v_env, v_tx, v_chain, g.code, (p->>'quantity')::integer, coalesce(g.credits, 0) * (p->>'quantity')::integer,
      (p->>'priceMilli')::bigint, p->>'currency', p->>'storefront', (p->>'purchasedAt')::timestamptz, v_expires)
    on conflict (store, environment, transaction_id) do nothing;
  select * into b from companion_private.billing_purchases where store = v_store and environment = v_env and transaction_id = v_tx for update;
  if b.owner_id is null and v_owner is not null then
    update companion_private.billing_purchases set owner_id = v_owner where id = b.id;
  end if;
  perform companion_private.billing_refund(b.id, (p->>'refundMilli')::integer, (p->>'signedAt')::timestamptz);
  select * into b from companion_private.billing_purchases where id = b.id;

  v_status := case when not exists(select 1 from public.owners o where o.id = b.owner_id) then 'NO_OWNER'
    when b.environment = 'SANDBOX' and not exists(select 1 from companion_private.billing_policy r where b.owner_id = any(r.test_owners)) then 'TEST_ONLY'
    else 'DONE' end;
  if v_status = 'DONE' and b.granted_at is null then
    v_credits := b.credits - b.credits * b.refund_milli / 100000;
    if v_credits > 0 then
      perform companion_private.wallet_for(b.owner_id);
      if b.environment = 'SANDBOX' then perform companion_private.wallet_book(b.owner_id, 'GRANT', 'test:' || b.id, v_credits, 0, p_note => 'test purchase');
      else perform companion_private.wallet_book(b.owner_id, 'PURCHASE', b.id::text, 0, v_credits); end if;
      perform companion_private.wallet_settle(b.owner_id, b.id::text);
    end if;
    update companion_private.billing_purchases set granted_at = now() where id = b.id returning * into b;
  end if;
  if g.kind = 'MEMBERSHIP' then
    -- As of when it was bought. A renewal may be signed a little before its period begins: not later than that,
    -- or what the store says in between would count as older.
    perform companion_private.billing_membership(v_store, v_env, v_chain, g.code, b.owner_id, case when v_revoked is null then 'ACTIVE' else 'REVOKED' end,
      b.purchased_at, v_expires, null, null, coalesce(v_revoked, least(b.purchased_at, (p->>'signedAt')::timestamptz)), false);
  end if;
  update companion_private.billing_events set result = 'DONE', received_at = now() where store = v_store and event_id = v_note;
  -- Somebody else's is booked for them all the same; who asked only hears that it is not theirs.
  return jsonb_build_object('status', case when p_signed_in is not null and b.owner_id is distinct from p_signed_in then 'OTHER_ACCOUNT' else v_status end,
    'finish', b.granted_at is not null);
end $function$
;
-- called by: nobody but other functions
