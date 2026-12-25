begin;

-- Selling credits and memberships, switched off: no product, no price, sales off, the wallet off.
--
-- 1. What a store says was bought (billing_purchases: one row per charge, a renewal is one of its own),
--    counted once for everybody: (store, environment, transaction id) is unique, whoever brings it. What
--    a store says of a subscription now (billing_memberships). The API server checks the store's
--    signature (backend/src/billing/apple.ts) and hands over what it read; the rules are here. Every
--    store writes to the same tables.
-- 2. A refund is a state, not an event: how much of this charge is given back now, as of the time the
--    store signed. The same one twice, or an old one late, changes nothing. Credits already spent are
--    owed (wallets.owed_credits): what can be spent is gifts + bought - owed. Until now a refund of
--    credits that were spent was refused by the check on paid_credits, and so lost.
-- 3. What a reply is paid with is decided in compute_book alone, in this order: the platform's daily cap;
--    the day's quota (chat_quota, or the member's plan), which takes no credits; then credits, up to so
--    much a day (billing_policy). While the wallet was on, there was no daily quota at all.
-- 4. Two switches. Sales (billing_policy.sales): off, nothing is offered; renewals and refunds of what was
--    sold go on. The wallet (wallet_policy.enabled, 0051): off, no credits are spent or offered; bought ones stay.
-- 5. Once somebody has bought credits, what one credit is worth (wallet_policy.credits_per_cent) stays.
--
-- A closed account's purchases and memberships stay, like its wallet history (0139): amounts, times and
-- ids, no foreign key to the Owner. A refund that comes after the account was closed is still booked.

-- ---------- the wallet can owe ----------

alter table companion_private.wallets add column owed_credits bigint not null default 0 check (owed_credits >= 0);
alter table companion_private.wallet_entries add column delta_owed bigint not null default 0;
-- A purchase or a refund is booked once over all Owners, not once for each of them.
create unique index wallet_entries_store on companion_private.wallet_entries(kind, request_id) where kind in ('PURCHASE', 'REFUND');
create index wallet_entries_time on companion_private.wallet_entries(owner_id, created_at);

-- As in 0051, plus p_owed: what is owed after a refund, on the same row.
drop function companion_private.wallet_book(uuid, text, text, bigint, bigint, text, uuid, text, text);
create function companion_private.wallet_book(p_owner uuid, p_kind text, p_request text, p_free bigint, p_paid bigint,
  p_purpose text default null, p_companion uuid default null, p_price_version text default null, p_note text default null,
  p_owed bigint default 0)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  insert into companion_private.wallet_entries(owner_id, kind, request_id, purpose, companion_id, delta_free, delta_paid, delta_owed,
      price_version, note, operator)
    values (p_owner, p_kind, p_request, p_purpose, p_companion, p_free, p_paid, p_owed, p_price_version, p_note,
      case when p_kind = 'ADJUST' then session_user::text end)
    on conflict (owner_id, kind, request_id) do nothing;
  if not found then return false; end if;
  update companion_private.wallets set free_credits = free_credits + p_free, paid_credits = paid_credits + p_paid,
    owed_credits = owed_credits + p_owed, version = version + 1, updated_at = now() where owner_id = p_owner;
  return true;
end $$;

-- Bought credits that come in while some are owed pay that first: the rest of the refund, taken now.
create function companion_private.wallet_settle(p_owner uuid, p_request text)
returns void language plpgsql security definer set search_path='' as $$
declare n bigint;
begin
  select least(paid_credits, owed_credits) into n from companion_private.wallets where owner_id = p_owner for update;
  if n > 0 then perform companion_private.wallet_book(p_owner, 'REFUND', p_request || ':owed', 0, -n, p_owed => -n); end if;
end $$;

-- As in 0051, plus: what comes back pays what is owed first (a refund while a reply held the credits).
create or replace function companion_private.wallet_close(p_tx uuid, p_cost_minor bigint)
returns void language plpgsql security definer set search_path='' as $$
declare h companion_private.wallet_holds%rowtype; back bigint; back_paid bigint;
begin
  select * into h from companion_private.wallet_holds where compute_tx = p_tx;
  if not found then return; end if;
  perform 1 from companion_private.wallets where owner_id = h.owner_id for update;
  select * into h from companion_private.wallet_holds where compute_tx = p_tx for update;
  if not found then return; end if;
  back := greatest(0, h.free_held + h.paid_held - coalesce(p_cost_minor, 0) * h.credits_per_cent);
  back_paid := least(back, h.paid_held);
  perform companion_private.wallet_book(h.owner_id, 'RELEASE', p_tx::text, back - back_paid, back_paid, h.purpose, h.companion_id,
    companion_private.wallet_price_version(h.credits_per_cent));
  perform companion_private.wallet_settle(h.owner_id, p_tx::text);
  delete from companion_private.wallet_holds where compute_tx = p_tx;
end $$;

-- ---------- what is sold, and the rules ----------

-- What a member may use in a day. Empty, or less than everybody has: as everybody (chat_quota). No rows until there is a plan to sell.
create table companion_private.billing_plans (
  code text primary key check (code ~ '^[a-z0-9._]{1,60}$'),
  title text not null check (char_length(title) between 1 and 20),
  -- Of two memberships at once, the plan with the higher rank counts.
  rank integer not null default 0 check (rank between 0 and 1000),
  daily_calls integer check (daily_calls between 0 and 100000),
  daily_cost_minor bigint check (daily_cost_minor between 0 and 1000000),
  owner_daily_calls integer check (owner_daily_calls between 0 and 1000000),
  owner_daily_cost_minor bigint check (owner_daily_cost_minor between 0 and 1000000),
  daily_voice integer check (daily_voice between 0 and 100000),
  daily_images integer check (daily_images between 0 and 100000),
  updated_at timestamptz not null default now()
);

-- One code for a product at every store. Its price and its name are at the store.
create table companion_private.billing_products (
  code text primary key check (code ~ '^[a-z0-9._]{1,60}$'),
  kind text not null check (kind in ('CREDITS', 'MEMBERSHIP')),
  credits bigint check (credits between 1 and 100000000),
  plan text references companion_private.billing_plans(code),
  on_sale boolean not null default false,
  updated_at timestamptz not null default now(),
  check ((kind = 'CREDITS') = (credits is not null) and (kind = 'MEMBERSHIP') = (plan is not null))
);

-- Placeholders until the founders decide.
create table companion_private.billing_policy (
  singleton boolean primary key default true check (singleton),
  sales boolean not null default false,
  -- What one Owner may spend in credits a day, in cents of model cost: a stolen account does not empty the wallet at once.
  credit_daily_cost_minor bigint not null default 500 check (credit_daily_cost_minor between 0 and 1000000),
  -- Whether what nobody waits for (a diary, a post) may be paid with bought credits. Gifts it may always use.
  background_paid boolean not null default false,
  -- How long a membership goes on past its end when the store's word of the renewal is late.
  late_hours integer not null default 24 check (late_hours between 0 and 168),
  -- Who gets what is bought in a store's test environment, where nothing is paid: the store's reviewer, the team.
  test_owners uuid[] not null default '{}' check (cardinality(test_owners) <= 50),
  -- So many refunds in 90 days: the console names the Owner. Nothing else happens.
  refunds_to_show integer not null default 2 check (refunds_to_show between 1 and 1000),
  updated_at timestamptz not null default now()
);
insert into companion_private.billing_policy default values;

create table companion_private.billing_purchases (
  id uuid primary key default gen_random_uuid(),
  -- No foreign key: the row outlives the account. Null: bought outside the App, and nobody has claimed it yet.
  owner_id uuid,
  store text not null check (store in ('APPLE', 'GOOGLE', 'WEB')),
  environment text not null check (environment in ('PRODUCTION', 'SANDBOX')),
  transaction_id text not null check (char_length(transaction_id) between 1 and 200),
  -- The subscription a renewal belongs to; of a single purchase, its own first transaction.
  chain_id text not null check (char_length(chain_id) between 1 and 200),
  product text not null references companion_private.billing_products(code),
  quantity integer not null default 1 check (quantity between 1 and 100),
  -- What it was worth when it was bought: changing the product later changes nothing here.
  credits bigint not null default 0 check (credits >= 0),
  -- As the store tells it (a thousandth of the currency): to look at, not for the books.
  price_milli bigint, currency text check (char_length(currency) <= 10), storefront text check (char_length(storefront) <= 10),
  purchased_at timestamptz not null, expires_at timestamptz,
  granted_at timestamptz,
  -- How much of it is given back, 100000 for all of it, as of the time the store signed that.
  refund_milli integer not null default 0 check (refund_milli between 0 and 100000),
  refund_signed_at timestamptz, refund_changes integer not null default 0,
  created_at timestamptz not null default now(),
  unique (store, environment, transaction_id)
);
create index billing_purchases_owner on companion_private.billing_purchases(owner_id, purchased_at desc);
create index billing_purchases_chain on companion_private.billing_purchases(store, environment, chain_id);
create index billing_purchases_refunded on companion_private.billing_purchases(refund_signed_at) where refund_milli > 0;

create table companion_private.billing_memberships (
  store text not null, environment text not null, chain_id text not null,
  owner_id uuid,
  product text not null references companion_private.billing_products(code),
  -- RETRY: the store could not charge and goes on trying. GRACE: the same, and the member keeps it until grace_until.
  state text not null check (state in ('ACTIVE', 'GRACE', 'RETRY', 'EXPIRED', 'REVOKED')),
  -- The newest period we know of: when it was bought, when it ends.
  began_at timestamptz not null, expires_at timestamptz not null, grace_until timestamptz,
  auto_renew boolean, -- null: the store has not said yet
  signed_at timestamptz not null, updated_at timestamptz not null default now(),
  primary key (store, environment, chain_id)
);
create index billing_memberships_owner on companion_private.billing_memberships(owner_id);

-- What the stores told us, by the id they gave it: so that each is taken once, and to look into what went
-- wrong. Never the text itself. NOT_READY: about a product the console does not know; the store sends it again.
create table companion_private.billing_events (
  store text not null, event_id text not null check (char_length(event_id) between 1 and 250),
  kind text not null check (char_length(kind) between 1 and 100),
  transaction_id text, product text,
  result text not null check (result in ('NEW', 'DONE', 'OTHER_ACCOUNT', 'NO_OWNER', 'TEST_ONLY', 'NOT_READY', 'IGNORED')),
  signed_at timestamptz, received_at timestamptz not null default now(),
  primary key (store, event_id)
);
create index billing_events_waiting on companion_private.billing_events(received_at) where result = 'NOT_READY';

do $$ declare t text; begin
  foreach t in array array['billing_plans', 'billing_products', 'billing_policy', 'billing_purchases', 'billing_memberships', 'billing_events'] loop
    execute format('alter table companion_private.%I enable row level security', t);
    execute format('alter table companion_private.%I force row level security', t);
    execute format('revoke all on companion_private.%I from public, anon, authenticated', t);
  end loop;
end $$;

-- ---------- members ----------

-- The Owner's membership that counts now, if they have one. Worked out each time: somebody may have two
-- (one of them refunded), and time alone ends one.
create function companion_private.billing_member(p_owner uuid)
returns companion_private.billing_memberships language sql stable security definer set search_path='' as $$
  select m from companion_private.billing_memberships m
    join companion_private.billing_products g on g.code = m.product
    join companion_private.billing_plans p on p.code = g.plan
    cross join companion_private.billing_policy r
  where m.owner_id = p_owner and m.state in ('ACTIVE', 'GRACE')
    and now() < coalesce(case when m.state = 'GRACE' then m.grace_until end, m.expires_at) + make_interval(hours => r.late_hours)
    and (m.environment = 'PRODUCTION' or m.owner_id = any(r.test_owners))
  order by p.rank desc, m.expires_at desc limit 1
$$;

-- chat_quota as it is for this Owner: of a member's plan and what everybody has, the larger one each time. Who pays never
-- has less, also when everybody is given more later.
create function companion_private.owner_quota(p_owner uuid)
returns companion_private.chat_quota language plpgsql stable security definer set search_path='' as $$
declare q companion_private.chat_quota%rowtype; p companion_private.billing_plans%rowtype;
begin
  select * into q from companion_private.chat_quota;
  select x.* into p from companion_private.billing_products g join companion_private.billing_plans x on x.code = g.plan
    where g.code = (companion_private.billing_member(p_owner)).product;
  if found then
    q.daily_calls := greatest(p.daily_calls, q.daily_calls);
    q.daily_cost_minor := greatest(p.daily_cost_minor, q.daily_cost_minor);
    q.owner_daily_calls := greatest(p.owner_daily_calls, q.owner_daily_calls);
    q.owner_daily_cost_minor := greatest(p.owner_daily_cost_minor, q.owner_daily_cost_minor);
    q.daily_voice := greatest(p.daily_voice, q.daily_voice);
    q.daily_images := greatest(p.daily_images, q.daily_images);
  end if;
  return q;
end $$;

-- Today's budgets were made with the quota of this morning: when a membership begins or is taken back
-- they follow at once. (One that runs out by itself counts until the day is over.)
create function companion_private.owner_quota_today(p_owner uuid)
returns void language plpgsql security definer set search_path='' as $$
declare q companion_private.chat_quota%rowtype := companion_private.owner_quota(p_owner);
begin
  update public.compute_budgets set max_model_calls = q.daily_calls, max_input_tokens = q.daily_calls::bigint * 16000,
      max_output_tokens = q.daily_calls::bigint * 2000, max_cost_minor = q.daily_cost_minor
    where owner_id = p_owner and period_start <= now() and now() < period_end and max_model_calls < 1000000;
end $$;

-- What a store says of a subscription, as of p_signed: older than what is known, it changes nothing of its
-- state. Whose it is, whoever paid for the newest period says (p_began), in whatever order the words come: a
-- refund of a month another account of ours once paid for does not give it back to that one. A purchase by
-- itself (p_whole false) says less than a notice about the whole subscription: only that a period began, or
-- that the newest one was taken back.
create function companion_private.billing_membership(p_store text, p_environment text, p_chain text, p_product text, p_owner uuid,
  p_state text, p_began timestamptz, p_expires timestamptz, p_grace timestamptz, p_renew boolean, p_signed timestamptz, p_whole boolean)
returns void language plpgsql security definer set search_path='' as $$
declare m companion_private.billing_memberships%rowtype; v_owner uuid := p_owner;
begin
  insert into companion_private.billing_memberships(store, environment, chain_id, owner_id, product, state, began_at, expires_at, grace_until, auto_renew, signed_at)
    values (p_store, p_environment, p_chain, p_owner, p_product, p_state, p_began, p_expires, p_grace, p_renew, p_signed) on conflict do nothing;
  if not found then
    select * into m from companion_private.billing_memberships where store = p_store and environment = p_environment and chain_id = p_chain for update;
    v_owner := case when p_began >= m.began_at then coalesce(p_owner, m.owner_id) else coalesce(m.owner_id, p_owner) end;
    if v_owner is distinct from m.owner_id or p_began > m.began_at then
      update companion_private.billing_memberships set owner_id = v_owner, began_at = greatest(p_began, m.began_at), updated_at = now()
        where store = p_store and environment = p_environment and chain_id = p_chain;
    end if;
    if p_whole and m.signed_at <= p_signed
      or m.signed_at < p_signed and (p_began > m.began_at or p_began = m.began_at and p_state = 'REVOKED') then
      update companion_private.billing_memberships set product = p_product, state = p_state, expires_at = p_expires, grace_until = p_grace,
          auto_renew = p_renew, signed_at = p_signed, updated_at = now()
        where store = p_store and environment = p_environment and chain_id = p_chain;
    end if;
  end if;
  if v_owner is not null then perform companion_private.owner_quota_today(v_owner); end if;
  if m.owner_id <> v_owner then perform companion_private.owner_quota_today(m.owner_id); end if;
end $$;

-- ---------- a purchase, a refund ----------

-- How much of a purchase is given back now (0 to 100000), as of p_signed. What was not granted yet only
-- remembers it: billing_record then grants the rest.
create function companion_private.billing_refund(p_purchase uuid, p_milli integer, p_signed timestamptz)
returns void language plpgsql security definer set search_path='' as $$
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
end $$;

-- What a store sold, whoever brings it: the App of the Owner who is signed in (p_signed_in), or the store
-- itself (null). It goes to the account the purchase names; one that names none (bought outside the App) to
-- the account of its subscription, or to the first Owner who brings it. Answers
--   status  DONE; OTHER_ACCOUNT: it belongs to somebody else; NO_OWNER: nobody to give it to yet;
--           TEST_ONLY: bought in the test environment by somebody who is not on the list: noted, nothing given;
--           NOT_READY: the console does not know this product (yet), or as something else than the store sold: nothing
--           noted but that, to be brought again;
--   finish  whether the App may tell the store that it was delivered.
create function companion_private.billing_record(p jsonb, p_signed_in uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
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
end $$;

-- ---------- what a reply is paid with ----------

-- As in 0051, plus: what is owed cannot be spent, and what nobody waits for does not touch bought credits
-- (billing_policy.background_paid).
create or replace function companion_private.wallet_check(p_owner uuid, p_cost_minor bigint, p_background boolean)
returns text language plpgsql security definer set search_path='' as $$
declare p companion_private.wallet_policy%rowtype; w companion_private.wallets%rowtype; v_need bigint; v_left bigint;
begin
  select * into p from companion_private.wallet_policy;
  if not p.enabled then return null; end if;
  w := companion_private.wallet_for(p_owner);
  if w.state = 'FROZEN' then return 'FROZEN'; end if;
  v_need := p_cost_minor * p.credits_per_cent;
  v_left := w.free_credits + w.paid_credits - w.owed_credits;
  if v_left < v_need + (case when p_background then p.background_floor else 0 end)
    or p_background and w.free_credits < v_need and not (select background_paid from companion_private.billing_policy) then
    return 'WALLET';
  end if;
  return null;
end $$;

-- What credits paid for today, in calls and in cents of model cost: of all the Owner's Companions, and of p_companion
-- alone. It does not use up the day's quota. What came back today of a call of yesterday is yesterday's, as in the
-- budgets. With the wallet off it counts for nothing: then the quota is all there is.
create function companion_private.credits_today(p_owner uuid, p_companion uuid, out calls bigint, out cents numeric, out calls_here bigint, out cents_here numeric)
language sql stable security definer set search_path='' as $$
  select count(*) filter (where e.kind = 'HOLD'), coalesce(sum(x.cents), 0),
      count(*) filter (where e.kind = 'HOLD' and e.companion_id = p_companion), coalesce(sum(x.cents) filter (where e.companion_id = p_companion), 0)
    from companion_private.wallet_policy p cross join (select date_trunc('day', now() at time zone 'UTC') at time zone 'UTC' as day) t
    join companion_private.wallet_entries e on p.enabled and e.owner_id = p_owner and e.created_at >= t.day and (e.kind = 'HOLD' or e.kind = 'RELEASE' and exists(
      select 1 from companion_private.wallet_entries h where h.owner_id = p_owner and h.kind = 'HOLD' and h.request_id = e.request_id and h.created_at >= t.day))
    cross join lateral (select -(e.delta_free + e.delta_paid) / substring(e.price_version from '\d+')::numeric as cents) x
$$;

-- As in 0138, but credits come after the day's quota, not instead of it. A member's quota is their plan's
-- (owner_quota). Answers QUOTA with the reason WALLET (too few credits), FROZEN or CREDIT_LIMIT (as much as
-- one Owner may spend in credits a day) when the quota is used up and credits do not help.
create or replace function companion_private.compute_book(p_owner uuid, p_companion uuid, p_reason text, p_event_type text, p_event uuid,
  p_purpose text, p_background boolean, p_provider text, p_model text, p_pricing_version text,
  p_input_tokens bigint, p_output_tokens bigint, p_cost_minor bigint, p_prompt_version text, p_memory_version text,
  p_router_version text, p_trace text, p_attempt integer, p_key text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare q companion_private.chat_quota%rowtype; cap companion_private.platform_spend_cap%rowtype; r record; today public.compute_budgets%rowtype;
  day timestamptz := date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';
  v_spent bigint; v_calls bigint; v_cost bigint; v_share numeric := case when p_background then 0.75 else 1 end;
  v_wallet boolean := (select enabled from companion_private.wallet_policy); v_used_up text; v_refused text; paid record;
begin
  if not companion_private.model_enabled(p_provider, p_model) then
    return jsonb_build_object('decision', 'DISABLED');
  end if;
  -- Locked, so two calls cannot both fit under the cap with room for one. The Owner's limit below
  -- relies on this lock too.
  select * into cap from companion_private.platform_spend_cap for update;
  if cap.enabled then
    v_spent := companion_private.platform_spent_today() + p_cost_minor;
    if v_spent > cap.daily_cost_minor then
      perform companion_private.limit_hit('PLATFORM');
      return jsonb_build_object('decision', 'DISABLED', 'reason', 'PLATFORM_LIMIT');
    elsif p_background and v_spent > cap.daily_cost_minor * 0.9 then
      return jsonb_build_object('decision', 'DISABLED', 'reason', 'PLATFORM_LIMIT');
    end if;
  end if;
  q := companion_private.owner_quota(p_owner);
  -- The wallet is locked before the budget, the order chat_settle takes them in.
  if v_wallet then perform companion_private.wallet_for(p_owner); end if;
  -- Today's free budget (the UTC day), created on first use. If another budget already covers part
  -- of today, none is created and the reservation below finds no budget: QUOTA.
  insert into public.compute_budgets(owner_id, companion_id, period_start, period_end, max_model_calls,
      max_input_tokens, max_output_tokens, max_cost_minor, currency)
    select p_owner, p_companion, day, day + interval '1 day', q.daily_calls, q.daily_calls::bigint * 16000,
      q.daily_calls::bigint * 2000, q.daily_cost_minor, q.currency
    where not exists(select 1 from public.compute_budgets b where b.owner_id = p_owner and b.companion_id = p_companion
      and b.period_start <= now() and now() < b.period_end)
    on conflict do nothing;
  -- While the wallet is on, today's budget must also hold what credits pay for: it does not stop the
  -- Companion then, and the day's quota is looked at here.
  if v_wallet then
    update public.compute_budgets set max_model_calls = 1000000, max_input_tokens = 1000000000000,
        max_output_tokens = 1000000000000, max_cost_minor = 100000000
      where owner_id = p_owner and companion_id = p_companion and period_start <= now() and now() < period_end
        and max_model_calls < 1000000;
  else
    -- The wallet was turned off today: today's budget goes back to the day's quota at once (what was
    -- already spent today counts against it), not at the next UTC day.
    update public.compute_budgets set max_model_calls = q.daily_calls, max_input_tokens = q.daily_calls::bigint * 16000,
        max_output_tokens = q.daily_calls::bigint * 2000, max_cost_minor = q.daily_cost_minor
      where owner_id = p_owner and companion_id = p_companion and period_start <= now() and now() < period_end
        and max_model_calls >= 1000000;
  end if;
  select * into paid from companion_private.credits_today(p_owner, p_companion);
  -- All the Owner's Companions together, a deleted one's calls of today included.
  select coalesce(sum(x.reserved_calls + x.settled_calls), 0), coalesce(sum(x.reserved_cost_minor + x.settled_cost_minor), 0)
    into v_calls, v_cost from public.compute_budgets x
    where x.owner_id = p_owner and x.period_start <= now() and now() < x.period_end;
  select * into today from public.compute_budgets x
    where x.owner_id = p_owner and x.companion_id = p_companion and x.period_start <= now() and now() < x.period_end;
  if v_calls - paid.calls + 1 > q.owner_daily_calls * v_share or v_cost - paid.cents + p_cost_minor > q.owner_daily_cost_minor * v_share then
    v_used_up := 'OWNER_LIMIT';
  -- Without the wallet the budget itself stops a reply (BUDGET_EXHAUSTED, from the ledger below).
  elsif (v_wallet or p_background)
    and (today.reserved_calls + today.settled_calls - paid.calls_here + 1 > (case when v_wallet then q.daily_calls else today.max_model_calls end) * v_share
      or today.reserved_cost_minor + today.settled_cost_minor - paid.cents_here + p_cost_minor > (case when v_wallet then q.daily_cost_minor else today.max_cost_minor end) * v_share) then
    v_used_up := case when p_background then 'KEPT_FOR_REPLIES' else 'BUDGET_EXHAUSTED' end;
  end if;
  if v_used_up is not null then
    v_refused := v_used_up;
    if v_wallet then
      v_refused := companion_private.wallet_check(p_owner, p_cost_minor, p_background);
      if v_refused is null and paid.cents + p_cost_minor > (select credit_daily_cost_minor from companion_private.billing_policy) then
        v_refused := 'CREDIT_LIMIT';
      end if;
    end if;
    if v_refused is not null then
      if v_used_up = 'OWNER_LIMIT' and not p_background then perform companion_private.limit_hit('OWNER', p_owner::text); end if;
      return jsonb_build_object('decision', 'QUOTA', 'reason', v_refused);
    end if;
  end if;
  begin
    select * into r from companion_private.reserve_compute_transaction(p_owner, p_companion, null,
      p_reason, p_event_type, p_event, p_provider, null, p_model, p_model, 'OWNER', q.currency, p_pricing_version,
      p_input_tokens, p_output_tokens, p_cost_minor,
      p_prompt_version, (select i.version from public.companions x join public.companion_identities i on i.id = x.current_identity_version_id
        where x.id = p_companion), null, p_memory_version, 'encounter-safety/0.1.0', p_router_version,
      p_trace, p_attempt, null, p_key,
      encode(sha256(convert_to(concat_ws(':', p_key, p_provider, p_model, p_input_tokens, p_output_tokens, p_cost_minor),'UTF8')), 'hex'));
  exception when sqlstate 'P0001' then -- no budget covers now
    return jsonb_build_object('decision', 'QUOTA', 'reason', 'NO_BUDGET');
  end;
  if r.decision <> 'RESERVED' then return jsonb_build_object('decision', 'QUOTA', 'reason', r.outcome_code); end if;
  perform companion_private.start_compute_transaction(p_owner, r.transaction_id);
  -- Credits only for what the day's quota does not cover.
  if v_used_up is not null then perform companion_private.wallet_hold(p_owner, p_companion, r.transaction_id, p_cost_minor, p_purpose); end if;
  return jsonb_build_object('decision', 'RESERVED', 'transactionId', r.transaction_id);
end $$;

-- ---------- what the Owner sees of it ----------

-- As in 0149, with the Owner's own quota (a member's is higher), without what credits paid for, and less what is owed.
create or replace function public.wallet_get()
returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner(); p companion_private.wallet_policy%rowtype; w companion_private.wallets%rowtype;
  held bigint; v_daily jsonb; q companion_private.chat_quota%rowtype; day timestamptz := date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';
begin
  if o is null then raise exception using errcode='42501', message='active Owner authentication is required'; end if;
  select * into p from companion_private.wallet_policy;
  q := companion_private.owner_quota(o);
  select jsonb_build_object('usedCalls', case when b.cost - c.cents >= q.owner_daily_cost_minor then q.owner_daily_calls else least(b.calls - c.calls, q.owner_daily_calls) end,
      'maxCalls', q.owner_daily_calls, 'resetsAt', day + interval '24 hours')
    into v_daily from (select coalesce(sum(x.reserved_calls + x.settled_calls), 0) as calls, coalesce(sum(x.reserved_cost_minor + x.settled_cost_minor), 0) as cost
      from public.compute_budgets x where x.owner_id = o and x.period_start <= now() and now() < x.period_end) b
    cross join companion_private.credits_today(o, null) c;
  if not p.enabled then return jsonb_build_object('enabled', false, 'daily', v_daily); end if;
  w := companion_private.wallet_for(o);
  select coalesce(sum(free_held + paid_held), 0) into held from companion_private.wallet_holds where owner_id = o;
  return jsonb_build_object('enabled', true, 'daily', v_daily, 'state', w.state, 'available', greatest(0, w.free_credits + w.paid_credits - w.owed_credits),
    'freeCredits', w.free_credits, 'paidCredits', w.paid_credits, 'reserved', held,
    'creditsPerCent', p.credits_per_cent, 'priceVersion', companion_private.wallet_price_version(p.credits_per_cent),
    'version', w.version);
end $$;

-- As in 0152, but a refund counts whole, also what had been spent of it and is owed now. So the credits of all rows add
-- up to what can be spent (or to what is missing), and paying off what is owed, which changes nothing of that, is left out.
create or replace function public.wallet_entries_list(p_before timestamptz default null)
returns jsonb language sql stable security definer set search_path='' as $$
  with page as (
    select e.id, e.created_at, e.kind, e.purpose, e.companion_id, r.id as released,
      e.delta_free + e.delta_paid - e.delta_owed + coalesce(r.delta_free + r.delta_paid, 0) as credits
    from (select companion_private.chat_owner() as id) o
    join companion_private.wallet_entries e on e.owner_id = o.id and e.kind <> 'RELEASE'
    left join companion_private.wallet_entries r on e.kind = 'HOLD' and r.owner_id = e.owner_id and r.kind = 'RELEASE' and r.request_id = e.request_id
    where (p_before is null or e.created_at < p_before)
      and (r.id is null or e.delta_free + e.delta_paid + r.delta_free + r.delta_paid <> 0)
      and (e.kind <> 'REFUND' or e.delta_free + e.delta_paid <> e.delta_owed)
    order by e.created_at desc fetch first 30 rows with ties)
  select jsonb_build_object(
    'items', coalesce(jsonb_agg(jsonb_build_object('at', p.created_at, 'kind', case p.kind when 'HOLD' then 'USE' else p.kind end,
        'purpose', p.purpose, 'credits', p.credits, 'running', p.kind = 'HOLD' and p.released is null,
        'companion', (select companion_private.chat_companion_json(c.id) from public.companions c where c.id = p.companion_id and c.status <> 'DELETED'))
      order by p.created_at desc, p.id desc), '[]'),
    'nextCursor', case when count(*) >= 30 then to_char(min(p.created_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') end)
  from page p
$$;

-- ---------- a member's voice messages and pictures ----------

-- As in 0138, with the Owner's own quota (owner_quota).
create or replace function public.chat_voice_left()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
      'left', case when x.capped is null then greatest(0, q.daily_voice - companion_private.chat_voice_used(false)) else 0 end,
      'ownerLeft', case when x.capped is distinct from 'BOTH' then greatest(0, q.daily_owner_voice - companion_private.chat_voice_used(true)) else 0 end)
    || case when x.capped is null then '{}'::jsonb else jsonb_build_object('capped', x.capped) end
  from companion_private.owner_quota(companion_private.chat_owner()) q
  cross join lateral (select case when not c.enabled then null
      when s.spent + p.hear_cents_per_hour / 60 > c.daily_cost_minor then 'BOTH'
      when s.spent + 720 / 1000000.0 * p.speak_cents_per_million > c.daily_cost_minor * 0.9 then 'SPEAK' end as capped
    from companion_private.platform_spend_cap c cross join companion_private.voice_prices p
      cross join (select companion_private.platform_spent_today() as spent) s) x
  where companion_private.chat_owner() is not null
$$;

-- As in 0116, with the Owner's own quota of pictures.
create or replace function public.chat_send(p_chat uuid, p_body text, p_mentions uuid[], p_key text, p_images jsonb default null,
  p_share jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c companion_private.chats%rowtype; m companion_private.chat_messages%rowtype;
  v_mentions uuid[] := array(select unnest(p_mentions)); -- a plain list, like chat_open
  v_images jsonb := case when p_images is null or jsonb_typeof(p_images) = 'null' then '[]'::jsonb else p_images end;
  v_paths text[]; v_body text := btrim(p_body); v_share jsonb;
begin
  c := companion_private.chat_for(p_chat);
  if jsonb_typeof(v_images) <> 'array' or jsonb_array_length(v_images) > 4
    or exists(select 1 from jsonb_array_elements(v_images) e where jsonb_typeof(e) <> 'object'
      or jsonb_typeof(e->'path') is distinct from 'string' or not public.media_is_chat(e->>'path')
      or coalesce(e->>'width', '1') !~ '^[1-9][0-9]{0,4}$' or coalesce(e->>'height', '1') !~ '^[1-9][0-9]{0,4}$') then
    raise exception using errcode='22023', message='invalid message';
  end if;
  v_paths := array(select e->>'path' from jsonb_array_elements(v_images) with ordinality t(e, n) order by n);
  v_share := companion_private.share_input(p_share, companion_private.owner_human_actor(c.owner_id));
  -- Pictures can go without words; so can a share.
  if cardinality(v_paths) > 0 and (v_body is null or v_body !~ '\S') then v_body := '[图片]'; end if;
  if v_share is not null and (v_body is null or v_body !~ '\S') then v_body := '[分享]'; end if;
  if v_body is null or v_body !~ '\S' or char_length(v_body) > 2000 or p_key is null or p_key !~ '^[a-f0-9]{64}$'
    or cardinality(v_mentions) > 8 or (select count(distinct x) from unnest(v_mentions) x where x is not null) <> cardinality(v_mentions)
    or exists(select 1 from unnest(v_mentions) x where not exists(
      select 1 from companion_private.chat_members where chat_id = c.id and companion_id = x))
    or (select count(distinct x) from unnest(v_paths) x) <> cardinality(v_paths) then
    raise exception using errcode='22023', message='invalid message';
  end if;
  select * into m from companion_private.chat_messages where chat_id = c.id and key_hash = p_key;
  if found then
    if m.body is distinct from v_body or m.mentions <> v_mentions
      or v_paths <> array(select i.object_name from companion_private.chat_images i where i.message_id = m.id order by i.position)
      or m.share_kind is distinct from v_share->>'kind' or m.share_post_id is distinct from (v_share->>'postId')::uuid
      or m.share_comment_id is distinct from (v_share->>'commentId')::uuid then
      raise exception using errcode='23505', message='idempotency conflict';
    end if;
    return jsonb_build_object('message', companion_private.chat_message_json(m)) || companion_private.chat_progress(c);
  end if;
  if (select count(*) from companion_private.chat_messages x join companion_private.chats y on y.id = x.chat_id
      where y.owner_id = c.owner_id and x.companion_id is null and x.created_at > now() - interval '1 hour') >= 300 then
    raise exception using errcode='55000', message='chat message limit reached';
  end if;
  if cardinality(v_paths) > 0 then
    -- Files this Owner uploaded, each on no message yet.
    if exists(select 1 from unnest(v_paths) x where exists(select 1 from companion_private.chat_images i where i.object_name = x)
        or not exists(select 1 from storage.objects f where f.bucket_id = 'media' and f.name = x
          and f.owner_id::text = (select auth.uid())::text)) then
      raise exception using errcode='22023', message='invalid message';
    end if;
    if companion_private.chat_images_used() + cardinality(v_paths) > (companion_private.owner_quota(c.owner_id)).daily_images then
      raise exception using errcode='55000', message='image limit reached';
    end if;
  end if;
  insert into companion_private.chat_messages(chat_id, body, mentions, status, key_hash, shown_at,
      share_kind, share_post_id, share_comment_id)
    values (c.id, v_body, v_mentions, 'SENT', p_key, now(),
      v_share->>'kind', (v_share->>'postId')::uuid, (v_share->>'commentId')::uuid) returning * into m;
  insert into companion_private.chat_images(object_name, message_id, position, width, height)
    select e->>'path', m.id, n, (e->>'width')::integer, (e->>'height')::integer
    from jsonb_array_elements(v_images) with ordinality t(e, n);
  -- The Owner spoke: Companions stop answering each other, including what they had not shown yet.
  perform companion_private.chat_abandon_compute(c.owner_id, x.compute_tx) from companion_private.chat_messages x
    where x.chat_id = c.id and x.reply_to = 'COMPANION' and x.status = 'PENDING' and x.compute_tx is not null;
  delete from companion_private.chat_messages where chat_id = c.id and reply_to = 'COMPANION'
    and (status = 'PENDING' or shown_at > now());
  -- must: one-to-one, @mentioned, or ACTIVE. may: NORMAL with no mention. QUIET: not queued.
  insert into companion_private.chat_messages(chat_id, companion_id, status, reply_to, optional, typing_at)
  select c.id, mm.companion_id, 'PENDING', 'OWNER', not k.must,
    case when k.must then now() + companion_private.chat_seconds(1 + 2 * random()) end
  from companion_private.chat_members mm
  left join companion_private.chat_settings s on s.companion_id = mm.companion_id
  cross join lateral (select coalesce(s.group_activity, 'NORMAL') as activity) a
  cross join lateral (select c.direct_companion_id is not null or mm.companion_id = any(v_mentions)
    or (cardinality(v_mentions) = 0 and a.activity = 'ACTIVE') as must) k
  where mm.chat_id = c.id and companion_private.chat_companion_ok(c.owner_id, mm.companion_id)
    and (k.must or (cardinality(v_mentions) = 0 and a.activity = 'NORMAL'));
  update companion_private.chats set active_at = now() where id = c.id returning * into c;
  return jsonb_build_object('message', companion_private.chat_message_json(m)) || companion_private.chat_progress(c);
end $$;

-- ---------- for the API server ----------

-- GET /v0/billing. Credits are offered only to who can spend them: the wallet is on, and this Owner's is not frozen.
create function public.billing_get()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('accountToken', o.id,
    'products', case when r.sales then coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', g.code, 'kind', g.kind,
        'credits', g.credits, 'plan', g.plan, 'title', p.title)) order by g.kind, p.rank, g.credits, g.code)
      from companion_private.billing_products g left join companion_private.billing_plans p on p.code = g.plan
      where g.on_sale and (g.kind = 'MEMBERSHIP' or c.spendable)), '[]') else '[]' end,
    'membership', case when m.chain_id is not null then (select jsonb_strip_nulls(jsonb_build_object('plan', p.code, 'title', p.title, 'product', g.code,
        'store', m.store, 'state', m.state, 'expiresAt', m.expires_at, 'autoRenew', m.auto_renew))
      from companion_private.billing_products g join companion_private.billing_plans p on p.code = g.plan where g.code = m.product) end,
    'owedCredits', coalesce((select w.owed_credits from companion_private.wallets w where w.owner_id = o.id), 0))
  from (select companion_private.chat_owner() as id) o cross join companion_private.billing_policy r
    cross join lateral companion_private.billing_member(o.id) m
    cross join lateral (select p.enabled and not exists(select 1 from companion_private.wallets w where w.owner_id = o.id and w.state = 'FROZEN') as spendable
      from companion_private.wallet_policy p) c
$$;

-- POST /v0/billing/apple: one purchase the App of the signed-in Owner brings, its signature checked.
create function public.billing_submit(p_purchase jsonb)
returns jsonb language sql security definer set search_path='' as $$
  select companion_private.billing_record(p_purchase, companion_private.chat_owner())
$$;

-- POST /store/apple: a notice of the store itself, its signature checked. p_purchase: the charge it is about,
-- if any; p_membership: the subscription, as of the notice. The answer NOT_READY asks for it again later.
create function public.billing_notice(p_event jsonb, p_purchase jsonb default null, p_membership jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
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
end $$;

-- As in 0139, plus what the Owner bought, if anything.
create or replace function public.account_export()
returns jsonb language plpgsql security definer set search_path='' as $$
declare e jsonb := public.account_export_base(); o uuid := companion_private.chat_owner();
begin
  if e is null then return null; end if; -- too many exports this hour
  e := jsonb_set(e, '{community}', coalesce((select jsonb_agg(x || jsonb_build_object(
      'comments', coalesce((select jsonb_agg(m - '{likeCount,likedByMe}'::text[] order by j)
        from jsonb_array_elements(x->'comments') with ordinality b(m, j)), '[]'),
      'likedCommentIds', coalesce((select jsonb_agg(l.comment_id order by l.created_at, l.comment_id)
        from public.community_comment_likes l where l.actor_id = (x->'profile'->>'id')::uuid), '[]')) order by i)
    from jsonb_array_elements(e->'community') with ordinality a(x, i)), '[]'));
  return jsonb_set(e, '{companions}', coalesce((select jsonb_agg(x || jsonb_build_object(
      'days', coalesce((select jsonb_agg(companion_private.day_json(d) order by d.day, d.created_at)
        from companion_private.companion_days d where d.companion_id = (x->>'id')::uuid), '[]'),
      'secretPhrase', (select jsonb_build_object('phrase', s.phrase, 'meaning', s.meaning, 'updatedAt', s.updated_at)
        from companion_private.companion_secrets s where s.companion_id = (x->>'id')::uuid)) order by i)
    from jsonb_array_elements(e->'companions') with ordinality a(x, i)), '[]'))
    || jsonb_build_object('covenantAccepted', coalesce((select jsonb_agg(jsonb_build_object('version', version, 'acceptedAt', accepted_at) order by version)
      from companion_private.covenant_acceptances where owner_id = o), '[]'),
      'legalAccepted', coalesce((select jsonb_agg(jsonb_build_object('key', document, 'version', version, 'acceptedAt', accepted_at) order by accepted_at, document, version)
        from companion_private.legal_acceptances where owner_id = o), '[]'),
      'chatLogConsents', coalesce((select jsonb_agg(jsonb_build_object('importId', import_id, 'version', statement_version, 'consentedAt', consented_at) order by consented_at, import_id)
        from companion_private.chat_log_consents where owner_id = o), '[]'),
      'ownerCity', companion_private.owner_city_json(o),
      'directMessages', companion_private.dm_export(o),
      'birthDate', companion_private.owner_birth_date_json(o)->'birthDate')
    || (select case when count(*) = 0 then '{}'::jsonb else jsonb_build_object('purchases', jsonb_agg(companion_private.billing_purchase_json(b) order by b.purchased_at, b.id)) end
      from companion_private.billing_purchases b where b.owner_id = o);
end $$;

create function companion_private.billing_purchase_json(b companion_private.billing_purchases)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('store', b.store, 'test', b.environment = 'SANDBOX', 'transactionId', b.transaction_id, 'product', b.product,
    'quantity', b.quantity, 'credits', b.credits, 'purchasedAt', b.purchased_at, 'expiresAt', b.expires_at, 'refundedPercent', b.refund_milli / 1000.0)
$$;

-- ---------- for the operators (admin console), a 主管's ----------

-- The page 购买与会员.
create function companion_admin.billing()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'policy', (select jsonb_build_object('sales', r.sales, 'creditDailyCostMinor', r.credit_daily_cost_minor, 'backgroundPaid', r.background_paid,
        'lateHours', r.late_hours, 'testOwners', to_jsonb(r.test_owners), 'refundsToShow', r.refunds_to_show, 'updatedAt', r.updated_at) from companion_private.billing_policy r),
    'wallet', (select enabled from companion_private.wallet_policy),
    'plans', coalesce((select jsonb_agg(jsonb_build_object('code', p.code, 'title', p.title, 'rank', p.rank, 'dailyCalls', p.daily_calls, 'dailyCostMinor', p.daily_cost_minor,
        'ownerDailyCalls', p.owner_daily_calls, 'ownerDailyCostMinor', p.owner_daily_cost_minor, 'dailyVoice', p.daily_voice, 'dailyImages', p.daily_images,
        'members', (select count(distinct m.owner_id) from companion_private.billing_memberships m join companion_private.billing_products g on g.code = m.product
          where g.plan = p.code and m.environment = 'PRODUCTION' and m.state in ('ACTIVE', 'GRACE') and coalesce(m.grace_until, m.expires_at) > now())) order by p.rank, p.code)
      from companion_private.billing_plans p), '[]'),
    'products', coalesce((select jsonb_agg(jsonb_build_object('code', g.code, 'kind', g.kind, 'credits', g.credits, 'plan', g.plan, 'onSale', g.on_sale,
        'sold', (select count(*) from companion_private.billing_purchases b where b.product = g.code and b.environment = 'PRODUCTION')) order by g.kind, g.code)
      from companion_private.billing_products g), '[]'),
    -- Paid for and not given: a product the console does not know, or nobody it could be given to (an older
    -- month of a subscription somebody has claimed since is not one).
    'waiting', coalesce((select jsonb_agg(x.item order by x.at desc) from (
        select e.received_at as at, jsonb_build_object('store', e.store, 'transactionId', e.transaction_id, 'product', e.product, 'why', 'NOT_READY', 'at', e.received_at) as item
          from companion_private.billing_events e where e.result = 'NOT_READY' and e.kind = 'PURCHASE'
        union all select b.created_at, jsonb_build_object('store', b.store, 'transactionId', b.transaction_id, 'product', b.product, 'why', 'NO_OWNER', 'at', b.created_at)
          from companion_private.billing_purchases b where b.granted_at is null and b.environment = 'PRODUCTION' and b.refund_milli < 100000
            and not exists(select 1 from companion_private.billing_memberships m join public.owners o on o.id = m.owner_id
              where m.store = b.store and m.environment = b.environment and m.chain_id = b.chain_id)
        order by 1 desc limit 50) x), '[]'),
    'refunders', coalesce((select jsonb_agg(jsonb_build_object('ownerId', x.owner_id, 'refunds', x.n,
        'displayName', case when not companion_private.data_hidden(x.owner_id) then o.display_name end) order by x.n desc, x.owner_id)
      from (select b.owner_id, count(*) as n from companion_private.billing_purchases b cross join companion_private.billing_policy r
          where b.refund_milli > 0 and b.refund_signed_at > now() - interval '90 days' and b.environment = 'PRODUCTION' and b.owner_id is not null
          group by b.owner_id, r.refunds_to_show having count(*) >= r.refunds_to_show order by n desc, b.owner_id limit 50) x
      left join public.owners o on o.id = x.owner_id), '[]'))
$$;

-- One Owner's wallet, memberships and purchases (the newest 100). Null: a closed account, for whoever was not let in.
create function companion_admin.owner_billing(p_owner uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('ownerId', o.id,
    'wallet', (select jsonb_build_object('state', w.state, 'freeCredits', w.free_credits, 'paidCredits', w.paid_credits, 'owedCredits', w.owed_credits, 'updatedAt', w.updated_at)
      from companion_private.wallets w where w.owner_id = o.id),
    'plan', (select p.title from companion_private.billing_products g join companion_private.billing_plans p on p.code = g.plan
      where g.code = (companion_private.billing_member(o.id)).product),
    'memberships', coalesce((select jsonb_agg(jsonb_build_object('store', m.store, 'test', m.environment = 'SANDBOX', 'chainId', m.chain_id, 'product', m.product, 'state', m.state,
        'expiresAt', m.expires_at, 'graceUntil', m.grace_until, 'autoRenew', m.auto_renew, 'updatedAt', m.updated_at) order by m.expires_at desc, m.chain_id)
      from companion_private.billing_memberships m where m.owner_id = o.id), '[]'),
    'purchases', coalesce((select jsonb_agg(companion_private.billing_purchase_json(b) || jsonb_build_object('grantedAt', b.granted_at) order by b.purchased_at desc, b.id)
      from (select * from companion_private.billing_purchases where owner_id = o.id order by purchased_at desc, id limit 100) b), '[]'))
  from public.owners o where o.id = p_owner and not companion_private.data_hidden(o.id)
$$;

-- As in 0156, plus what is owed.
create or replace function companion_admin.owner_wallet(p_owner uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select case when not companion_private.data_hidden(p_owner) then jsonb_build_object(
    'enabled', (select p.enabled from companion_private.wallet_policy p),
    'wallet', (select jsonb_build_object('freeCredits', w.free_credits, 'paidCredits', w.paid_credits, 'owedCredits', w.owed_credits, 'state', w.state)
      from companion_private.wallets w where w.owner_id = p_owner),
    'entries', coalesce((select jsonb_agg(jsonb_build_object('at', e.created_at, 'kind', e.kind, 'purpose', e.purpose, 'free', e.delta_free, 'paid', e.delta_paid, 'owed', e.delta_owed,
        'note', e.note, 'operator', e.operator) order by e.id desc)
      from (select * from companion_private.wallet_entries x where x.owner_id = p_owner order by x.id desc limit 30) e), '[]')) end
$$;

-- As in 0156, but what is owed must add up too.
create or replace function companion_admin.cost_checks(p_month date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_from date := date_trunc('month', p_month)::date;
  v_to date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  t0 timestamptz := v_from::timestamp at time zone 'UTC';
  t1 timestamptz := (v_to + 1)::timestamp at time zone 'UTC';
  p companion_private.voice_prices%rowtype;
begin
  select * into p from companion_private.voice_prices;
  return jsonb_build_object(
    'storage', (select jsonb_build_object('files', count(*), 'bytes', coalesce(sum((o.metadata->>'size')::bigint), 0))
      from storage.objects o where o.bucket_id = 'media'),
    'byOwner', coalesce((select jsonb_agg(jsonb_build_object('ownerId', q.owner_id, 'displayName', case when not companion_private.data_hidden(q.owner_id) then o.display_name end,
        'modelCents', q.model_cents, 'modelCalls', q.calls, 'hearSeconds', round(q.hear_ms / 1000.0), 'speakPoints', q.points,
        'cents', q.cents) order by q.cents desc, q.owner_id)
      from (
        select u.owner_id, sum(u.model_cents) as model_cents, sum(u.calls) as calls, sum(u.hear_ms) as hear_ms, sum(u.points) as points,
          sum(u.model_cents) + sum(u.hear_ms) / 3600000.0 * p.hear_cents_per_hour + sum(u.points) / 1000000.0 * p.speak_cents_per_million as cents
        from (
          -- Model calls, read the way companion_admin.spend reads the ledger (USD only, like the page).
          select t.owner_id, u.actual_cost_minor + coalesce(r.cost, 0) - case when u.entry_type = 'RECONCILIATION' then u.cost_delta_minor else 0 end as model_cents,
            1 as calls, 0::bigint as hear_ms, 0::bigint as points
          from public.compute_ledger_entries u join public.compute_transactions t on t.id = u.transaction_id
            left join (select x.transaction_id, sum(x.cost_delta_minor) as cost from public.compute_ledger_entries x
              where x.entry_type = 'RECONCILIATION' group by x.transaction_id) r on r.transaction_id = u.transaction_id
          where t.currency = 'USD' and u.entry_type in ('SETTLEMENT', 'RECONCILIATION') and u.created_at >= t0 and u.created_at < t1
            and not exists(select 1 from public.compute_ledger_entries y where y.transaction_id = u.transaction_id
              and y.sequence > u.sequence and y.entry_type in ('SETTLEMENT', 'RECONCILIATION'))
          union all
          select v.owner_id, 0, 0, case when v.kind = 'HEAR' then v.amount else 0 end, case when v.kind = 'SPEAK' then v.amount else 0 end
          from companion_private.voice_usage v where v.created_at >= t0 and v.created_at < t1) u
        group by u.owner_id order by 6 desc, u.owner_id limit 20) q
      left join public.owners o on o.id = q.owner_id), '[]'),
    'wallets', (select jsonb_build_object('checked', count(*),
        'mismatched', coalesce(jsonb_agg(jsonb_build_object('ownerId', w.owner_id, 'freeCredits', w.free_credits, 'paidCredits', w.paid_credits, 'owedCredits', w.owed_credits,
            'ledgerFree', coalesce(l.free, 0), 'ledgerPaid', coalesce(l.paid, 0), 'ledgerOwed', coalesce(l.owed, 0)) order by w.owner_id)
          filter (where w.free_credits <> coalesce(l.free, 0) or w.paid_credits <> coalesce(l.paid, 0) or w.owed_credits <> coalesce(l.owed, 0)), '[]'))
      from companion_private.wallets w
      left join (select owner_id, sum(delta_free) as free, sum(delta_paid) as paid, sum(delta_owed) as owed from companion_private.wallet_entries group by owner_id) l
        on l.owner_id = w.owner_id));
end $$;

create function companion_admin.billing_plan_set(p_code text, p_title text, p_rank integer, p_daily_calls integer, p_daily_cost_minor bigint,
  p_owner_daily_calls integer, p_owner_daily_cost_minor bigint, p_daily_voice integer, p_daily_images integer, p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare v_before jsonb := (select to_jsonb(p) - '{code,updated_at}'::text[] from companion_private.billing_plans p where p.code = p_code); m uuid;
begin
  insert into companion_private.billing_plans(code, title, rank, daily_calls, daily_cost_minor, owner_daily_calls, owner_daily_cost_minor, daily_voice, daily_images)
    values (p_code, btrim(p_title), p_rank, p_daily_calls, p_daily_cost_minor, p_owner_daily_calls, p_owner_daily_cost_minor, p_daily_voice, p_daily_images)
    on conflict (code) do update set title = excluded.title, rank = excluded.rank, daily_calls = excluded.daily_calls, daily_cost_minor = excluded.daily_cost_minor,
      owner_daily_calls = excluded.owner_daily_calls, owner_daily_cost_minor = excluded.owner_daily_cost_minor, daily_voice = excluded.daily_voice,
      daily_images = excluded.daily_images, updated_at = now();
  -- Members have it at once, today included.
  for m in select distinct x.owner_id from companion_private.billing_memberships x join companion_private.billing_products g on g.code = x.product
      where g.plan = p_code and x.owner_id is not null and x.state in ('ACTIVE', 'GRACE') order by 1 loop
    perform companion_private.owner_quota_today(m);
  end loop;
  perform companion_private.admin_note('BILLING_PLAN', 'BILLING_PLAN', p_code, null, p_reason,
    (select to_jsonb(p) - '{code,updated_at}'::text[] from companion_private.billing_plans p where p.code = p_code) || jsonb_build_object('before', v_before));
end $$;

-- What a product gives may change: what was bought before keeps what it gave. What it is may not, once it was sold.
create function companion_admin.billing_product_set(p_code text, p_kind text, p_credits bigint, p_plan text, p_on_sale boolean, p_reason text)
returns void language plpgsql security definer set search_path='' as $$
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
end $$;

create function companion_admin.billing_policy_set(p_sales boolean, p_credit_daily_cost_minor bigint, p_background_paid boolean, p_late_hours integer,
  p_test_owners uuid[], p_refunds_to_show integer, p_reason text)
returns void language plpgsql security definer set search_path='' as $$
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
end $$;

-- A frozen wallet pays for nothing; the day's quota goes on, and purchases and refunds are still booked.
create function companion_admin.wallet_freeze(p_owner uuid, p_frozen boolean, p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare v_state text := case when p_frozen then 'FROZEN' else 'ACTIVE' end;
begin
  if p_frozen is null or not exists(select 1 from public.owners where id = p_owner) then
    raise exception using errcode='P0001', message='owner not found';
  end if;
  if (companion_private.wallet_for(p_owner)).state = v_state then
    raise exception using errcode='55000', message='wallet already in that state';
  end if;
  update companion_private.wallets set state = v_state, version = version + 1, updated_at = now() where owner_id = p_owner;
  perform companion_private.admin_note(case when p_frozen then 'WALLET_FREEZE' else 'WALLET_UNFREEZE' end, 'OWNER', p_owner::text, p_owner, p_reason);
end $$;

-- As in 0051, but once somebody has bought credits, what they are worth stays as it is: a new price is a new product.
create or replace function companion_admin.wallet_policy_set(p_enabled boolean, p_welcome_credits bigint, p_credits_per_cent integer,
  p_background_floor bigint, p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare p companion_private.wallet_policy%rowtype;
begin
  select * into p from companion_private.wallet_policy for update;
  if p_credits_per_cent <> p.credits_per_cent and exists(select 1 from companion_private.billing_purchases
      where environment = 'PRODUCTION' and credits > 0 and granted_at is not null) then
    raise exception using errcode='55000', message='credits were sold at this rate';
  end if;
  update companion_private.wallet_policy set enabled = p_enabled, welcome_credits = p_welcome_credits,
    credits_per_cent = p_credits_per_cent, background_floor = p_background_floor, updated_at = now();
  perform companion_private.admin_note('WALLET_POLICY', 'WALLET_POLICY', 'policy', null, p_reason, jsonb_build_object(
    'enabled', p_enabled, 'welcomeCredits', p_welcome_credits, 'creditsPerCent', p_credits_per_cent,
    'backgroundFloor', p_background_floor, 'before', jsonb_build_object('enabled', p.enabled,
      'welcomeCredits', p.welcome_credits, 'creditsPerCent', p.credits_per_cent, 'backgroundFloor', p.background_floor)));
end $$;

-- ---------- who may call what ----------

revoke all on function companion_private.wallet_book(uuid, text, text, bigint, bigint, text, uuid, text, text, bigint), companion_private.wallet_settle(uuid, text), companion_private.credits_today(uuid, uuid),
  companion_private.billing_member(uuid), companion_private.owner_quota(uuid), companion_private.owner_quota_today(uuid),
  companion_private.billing_membership(text, text, text, text, uuid, text, timestamptz, timestamptz, timestamptz, boolean, timestamptz, boolean),
  companion_private.billing_refund(uuid, integer, timestamptz), companion_private.billing_record(jsonb, uuid),
  companion_private.billing_purchase_json(companion_private.billing_purchases),
  public.billing_get(), public.billing_submit(jsonb), public.billing_notice(jsonb, jsonb, jsonb),
  companion_admin.billing(), companion_admin.owner_billing(uuid),
  companion_admin.billing_plan_set(text, text, integer, integer, bigint, integer, bigint, integer, integer, text),
  companion_admin.billing_product_set(text, text, bigint, text, boolean, text),
  companion_admin.billing_policy_set(boolean, bigint, boolean, integer, uuid[], integer, text), companion_admin.wallet_freeze(uuid, boolean, text)
  from public, anon, authenticated;
-- The API server alone: it has checked the store's signature.
grant execute on function public.billing_get(), public.billing_submit(jsonb), public.billing_notice(jsonb, jsonb, jsonb) to companion_api;
grant execute on function companion_admin.billing(), companion_admin.owner_billing(uuid),
  companion_admin.billing_plan_set(text, text, integer, integer, bigint, integer, bigint, integer, integer, text),
  companion_admin.billing_product_set(text, text, bigint, text, boolean, text),
  companion_admin.billing_policy_set(boolean, bigint, boolean, integer, uuid[], integer, text), companion_admin.wallet_freeze(uuid, boolean, text)
  to companion_admin;

insert into companion_private.schema_migrations(name) values ('202612250160_billing');
commit;
