/**
 * Selling credits and memberships (migration 0160), through the real database: what Apple signed (here an
 * Apple of our own, backend/test/apple-certificates.ts) goes in through the server's doors, and what the
 * Owner has afterwards is read back. Whatever order things come in, and however often, the wallet is what
 * its history adds up to.
 */
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import pg from "pg";
import { AppleStore } from "../src/billing/apple.ts";
import { BillingDoor } from "../src/billing/http.ts";
import { PostgresBillingAdapter, takeNotice } from "../src/billing/postgres.ts";
import { PostgresChatAdapter } from "../src/chat/postgres.ts";
import { createMobileDevHttpServer } from "../src/dev/mobile-http-server.ts";
import { createPgPool, PgOwnerExecutor } from "../src/persistence/postgres/index.ts";
import { APP_ID, apple, bought, BUNDLE, notice, transaction } from "../test/apple-certificates.ts";
import type { ApplePurchasesResult, Billing } from "../../contracts/billing.ts";
import type { AccountExport, Wallet, WalletEntryPage } from "../../contracts/chat.ts";

const connectionString = process.env.DATABASE_URL;
if (!connectionString || process.env.COMPANION_SOCIAL_DEV_DATABASE !== "1") throw Error("Disposable seeded development database required.");
const pool = createPgPool(connectionString);
const server = new PgOwnerExecutor(pool, null);
let groups = 0;
const passed = (name: string) => { groups += 1; console.log(`Billing integration ${groups}: ${name}`); };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;
const one = async (sql: string, values: unknown[] = []): Promise<Json> => (await pool.query(sql, values)).rows[0] as Json;
const keyHash = () => createHash("sha256").update(randomUUID()).digest("hex");
const code = (expected: string) => (error: unknown) => (error as { code?: string }).code === expected;
const DAY = 86_400_000, HOUR = 3_600_000;

const LOGIN = "admin_test_billing", PASSWORD = "admin-test-only";
await pool.query(`do $$ begin create role ${LOGIN} login password '${PASSWORD}' in role companion_admin; exception when duplicate_object then null; end $$`);
const url = new URL(connectionString);
url.username = LOGIN; url.password = PASSWORD;
const operator = new pg.Client({ connectionString: url.toString() });
await operator.connect();
const admin = async (fn: string, ...args: unknown[]): Promise<Json> =>
  (await operator.query(`select companion_admin.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as r`, args)).rows[0]!.r;

const signer = apple(), store = new AppleStore({ bundleId: BUNDLE, appId: APP_ID, root: signer.pem });

/** A new Owner with one Companion, and what their App and their chat may do. */
async function person() {
  const subject = randomUUID(), owner = randomUUID(), companion = randomUUID(), identity = randomUUID();
  await pool.query("insert into auth.users(id, email) values ($1, $2)", [subject, `billing-${subject}@example.test`]);
  await pool.query("insert into public.owners(id, auth_user_id, display_name) values ($1, $2, 'Billing')", [owner, subject]);
  await pool.query("insert into public.companions (id, owner_id, status, origin_type) values ($1, $2, 'ACTIVE', 'IMPORTED_CARD')", [companion, owner]);
  await pool.query(`insert into public.companion_identities (id, owner_id, companion_id, version, display_name, identity_document, source_manifest, content_hash, created_by, approved_by_owner_at)
    values ($1, $2, $3, 1, 'BillingCompanion', '{"persona":"calm"}', '{"fixture":"billing"}', repeat('f', 64), 'IMPORT_FIREWALL', now())`, [identity, owner, companion]);
  await pool.query("update public.companions set current_identity_version_id = $1 where id = $2", [identity, companion]);
  const executor = new PgOwnerExecutor(pool, subject);
  return { subject, owner, companion, billing: new PostgresBillingAdapter(executor), chat: new PostgresChatAdapter(executor) };
}
type Person = Awaited<ReturnType<typeof person>>;
/** What the App of this Owner brings. */
const brings = (who: Person, content: Json) => who.billing.submit(store.purchase(signer.jws(content)));
/** What Apple sends by itself. */
const sends = (type: string, content: Json | null, more: Parameters<typeof notice>[3] = {}) => takeNotice(server, store.notice(notice(signer, type, content, more)));
const buys = (who: Person, fields: Json = {}) => bought({ appAccountToken: who.owner, ...fields });
/** The same transaction later, so much of it given back (0: the refund was taken back). */
const refunded = (content: Json, percent: number, signedDate: number): Json => ({ ...content, signedDate, ...(percent === 0 ? {} : { revocationDate: signedDate - 1000, revocationReason: 0, revocationPercentage: percent * 1000 }) });

/** Free, bought and owed credits; the history must add up to them, whatever was done. */
async function wallet(who: Person): Promise<[number, number, number]> {
  const row = await one(`select coalesce(w.free_credits, 0)::int as free, coalesce(w.paid_credits, 0)::int as paid, coalesce(w.owed_credits, 0)::int as owed, l.*
    from (select coalesce(sum(delta_free), 0)::int as lf, coalesce(sum(delta_paid), 0)::int as lp, coalesce(sum(delta_owed), 0)::int as lo from companion_private.wallet_entries where owner_id = $1) l
    left join companion_private.wallets w on w.owner_id = $1`, [who.owner]);
  assert.deepEqual([row.free, row.paid, row.owed], [row.lf, row.lp, row.lo], "the wallet is what its history adds up to");
  return [row.free, row.paid, row.owed];
}
/** What the Owner's own App shows: what can be spent, today's free calls, and the list, which adds up to it. */
async function shown(who: Person): Promise<{ available: number; daily: [number, number]; list: [string, number][] }> {
  const w = await who.chat.wallet() as Extract<Wallet, { enabled: true }>, page = await who.chat.walletEntries(null) as WalletEntryPage;
  const list = page.items.map((e): [string, number] => [e.kind, e.credits]);
  assert.equal(w.available, Math.max(0, list.reduce((sum, [, credits]) => sum + credits, 0)), "the list adds up to what can be spent");
  return { available: w.available, daily: [w.daily!.usedCalls, w.daily!.maxCalls], list };
}
const entries = async (who: Person) => (await pool.query("select kind from companion_private.wallet_entries where owner_id = $1 order by id", [who.owner])).rows.map(r => r.kind as string);
/** One model call, booked the way chat_reserve and diary_reserve do. */
const book = async (who: Person, cost: number, background = false) => (await one(
  `select companion_private.compute_book($1, $2, $3, $4, $5, $6, $7, 'billing-test', 'm', 'test/1', 100, 100, $8, 'p', 'm', 'r', 'trace', 1, $9) as r`,
  [who.owner, who.companion, background ? "DIARY_ENTRY" : "OWNER_DIRECT_RESPONSE", background ? "DIARY_ENTRY" : "CHAT_MESSAGE", randomUUID(),
    background ? "DIARY" : "CHAT", background, cost, keyHash()])).r as { decision: string; reason?: string; transactionId: string };
const held = async (tx: string) => Boolean((await one("select exists(select 1 from companion_private.wallet_holds where compute_tx = $1) as r", [tx])).r);
/** Spends so many cents (ten credits each) of credits: the day's quota is none in this part. */
async function spend(who: Person, cents: number) {
  const call = await book(who, cents);
  assert.equal(call.decision, "RESERVED");
  await who.chat.settle(call.transactionId, 100, 100, cents, true);
}
const quota = (calls: number, cost: number, ownerCalls: number, ownerCost: number) => pool.query(
  "update companion_private.chat_quota set daily_calls = $1, daily_cost_minor = $2, owner_daily_calls = $3, owner_daily_cost_minor = $4", [calls, cost, ownerCalls, ownerCost]);

const saved = { quota: await one("select * from companion_private.chat_quota"), cap: await one("select * from companion_private.platform_spend_cap"),
  wallet: await one("select * from companion_private.wallet_policy") };
// Somebody new: the Owner the other suites share has asked for their five exports of this hour by now.
const A = await person();
const http = createMobileDevHttpServer({ pool, ownerId: A.owner, ownerSubject: A.subject, bearerToken: "billing-0",
  billing: new BillingDoor({ apple: store, server, log: () => undefined }) });
try {
  const base = await new Promise<string>(resolve => http.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(http.address() as AddressInfo).port}`)));
  const ask = async <T>(path: string, body?: unknown, signedIn = true) => {
    const response = await fetch(`${base}${path}`, { method: body === undefined ? "GET" : "POST", headers: { "content-type": "application/json", ...(signedIn ? { authorization: "Bearer billing-0" } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, data: await response.json() as T };
  };
  await pool.query("update companion_private.platform_spend_cap set enabled = false");

  // ---- as it is delivered: nothing sold, everything off ----
  const first = await admin("billing");
  assert.deepEqual([first.policy.sales, first.wallet, first.policy.creditDailyCostMinor, first.policy.backgroundPaid, first.policy.lateHours, first.policy.testOwners, first.policy.refundsToShow],
    [false, false, 500, false, 24, [], 2], "the placeholders");
  assert.deepEqual((await ask<Billing>("/v0/billing")).data, { accountToken: A.owner, products: [], membership: null, owedCredits: 0 });
  // A purchase of something the console does not know is not lost: Apple sends it again, and the operators see it.
  const early = await person(), surprise = buys(early, { productId: "credits.test.small" });
  assert.equal((await ask<{ code: string }>("/store/apple", { signedPayload: notice(signer, "ONE_TIME_CHARGE", surprise, { id: "early" }) }, false)).status, 503);
  assert.deepEqual([await brings(early, surprise), await wallet(early)], [{ status: "NOT_READY", finish: false }, [0, 0, 0]]);
  const waiting = async () => ((await admin("billing")).waiting as Json[]).filter(w => w.transactionId === surprise.transactionId).map(w => [w.product, w.why]);
  assert.deepEqual(await waiting(), [["credits.test.small", "NOT_READY"]]);

  assert.equal("purchases" in JSON.parse((await early.chat.exportAccount())!), false, "nothing bought, nothing new in the Owner's copy");

  await admin("billing_plan_set", "test.plus", "测试会员", 1, 4, 100, 6, 100, null, null, "测试");
  await admin("billing_plan_set", "test.pro", "测试高级", 2, 9, 100, null, null, 77, 88, "测试");
  await admin("billing_product_set", "credits.test.small", "CREDITS", 1000, null, true, "测试");
  await admin("billing_product_set", "test.plus.month", "MEMBERSHIP", null, "test.plus", true, "测试");
  await admin("billing_product_set", "test.pro.month", "MEMBERSHIP", null, "test.pro", true, "测试");
  assert.equal((await ask<{ status: string }>("/store/apple", { signedPayload: notice(signer, "ONE_TIME_CHARGE", surprise, { id: "early" }) }, false)).data.status, "DONE");
  assert.deepEqual([await wallet(early), await waiting()], [[0, 1000, 0], []], "the same notice again, once the product is there");
  assert.deepEqual((await ask<Billing>("/v0/billing")).data.products, [], "sales are still off");
  await admin("billing_policy_set", true, 500, false, 24, [], 2, "开卖");
  // Credits only to who can spend them.
  const offered = async () => (await ask<Billing>("/v0/billing")).data.products, memberships = [{ id: "test.plus.month", kind: "MEMBERSHIP", plan: "test.plus", title: "测试会员" }, { id: "test.pro.month", kind: "MEMBERSHIP", plan: "test.pro", title: "测试高级" }];
  const walletOn = (on: boolean) => pool.query("update companion_private.wallet_policy set enabled = $1", [on]);
  assert.deepEqual(await offered(), memberships, "the wallet is off");
  await admin("wallet_freeze", A.owner, true, "先冻结");
  await walletOn(true);
  assert.deepEqual(await offered(), memberships, "this Owner's is frozen");
  await walletOn(false);
  await admin("wallet_freeze", A.owner, false, "解冻");
  await walletOn(true);
  assert.deepEqual(await offered(), [{ id: "credits.test.small", kind: "CREDITS", credits: 1000 }, ...memberships]);
  await walletOn(false);
  await admin("billing_policy_set", false, 500, false, 24, [], 2, "先不卖");
  passed("nothing is sold until the operators say so; a purchase the console does not know waits and is not lost");

  // ---- one charge, once ----
  const SMALL = "credits.test.small";
  {
    const mine = bought({ appAccountToken: A.owner, productId: SMALL });
    const before = Number((await one("select coalesce(max(paid_credits), 0) as n from companion_private.wallets where owner_id = $1", [A.owner])).n);
    const app = await ask<ApplePurchasesResult>("/v0/billing/apple", { transactions: [signer.jws(mine), apple().jws(mine)] });
    assert.deepEqual(app.data.items, [{ transactionId: mine.transactionId, status: "DONE", finish: true }, { transactionId: null, status: "INVALID", finish: false }]);
    assert.deepEqual((await ask("/store/apple", { signedPayload: notice(signer, "ONE_TIME_CHARGE", mine) }, false)).data, { status: "DONE" });
    assert.equal(Number((await one("select paid_credits as n from companion_private.wallets where owner_id = $1", [A.owner])).n), before + 1000, "the App and Apple both bring it: booked once, also while sales are off");
    const copy = (await ask<AccountExport>("/v0/export")).data;
    assert.deepEqual(copy.purchases?.filter(p => p.transactionId === mine.transactionId).map(p => [p.store, p.product, p.credits, p.expiresAt, p.refundedPercent, p.test]), [["APPLE", SMALL, 1000, null, 0, false]]);
  }
  const ann = await person(), bob = await person();
  const crowd = buys(ann, { productId: SMALL, quantity: 2 });
  const all = await Promise.all(Array.from({ length: 25 }, (_, i) => i % 2 === 0 ? brings(ann, crowd) : sends("ONE_TIME_CHARGE", crowd)));
  assert.ok(all.every(r => typeof r === "string" ? r === "DONE" : r.status === "DONE" && r.finish));
  assert.deepEqual([await wallet(ann), await entries(ann)], [[0, 2000, 0], ["PURCHASE"]], "25 at the same time");
  // Somebody else's, and one that names nobody.
  assert.deepEqual(await brings(bob, crowd), { status: "OTHER_ACCOUNT", finish: true });
  const forAnn = buys(ann, { productId: SMALL });
  assert.deepEqual([await brings(bob, forAnn), await wallet(ann), await wallet(bob)], [{ status: "OTHER_ACCOUNT", finish: true }, [0, 3000, 0], [0, 0, 0]], "whoever brings it, it goes to the account it names");
  const outside = bought({ productId: SMALL });
  assert.equal(await sends("ONE_TIME_CHARGE", outside), "NO_OWNER");
  assert.ok(((await admin("billing")).waiting as Json[]).some(w => w.transactionId === outside.transactionId && w.why === "NO_OWNER"));
  assert.deepEqual([await brings(bob, outside), await brings(ann, outside), await wallet(bob)], [{ status: "DONE", finish: true }, { status: "OTHER_ACCOUNT", finish: true }, [0, 1000, 0]], "the first who is signed in");
  const stray = bought({ productId: SMALL, appAccountToken: randomUUID() });
  assert.deepEqual([await sends("ONE_TIME_CHARGE", stray), await brings(bob, stray)], ["NO_OWNER", { status: "OTHER_ACCOUNT", finish: false }], "an account that is not here (another server's)");
  // Partly given back before anybody claimed it: what is left of it.
  const late = bought({ productId: SMALL });
  assert.equal(await sends("REFUND", refunded(late, 40, Date.now())), "NO_OWNER");
  await brings(bob, late);
  assert.deepEqual(await wallet(bob), [0, 1600, 0]);
  // The history itself takes a store's transaction once over all Owners (it used to be once for each).
  const twice = (who: Person) => pool.query("select companion_private.wallet_book($1, 'PURCHASE', 'store-tx-1', 0, 500) as r", [who.owner]);
  assert.deepEqual([(await twice(ann)).rows[0].r, (await twice(ann)).rows[0].r], [true, false]);
  await assert.rejects(twice(bob), code("23505"));
  passed("a charge is booked once: by the App and by Apple, 25 at once, for the account it names and no other");

  // ---- refunds ----
  await quota(0, 0, 0, 0); // every reply below is paid with credits
  await pool.query("update companion_private.wallet_policy set enabled = true, welcome_credits = 0, credits_per_cent = 10, background_floor = 0");
  const now = Date.now();
  const spent900 = async () => { const who = await person(), content = buys(who, { productId: SMALL }); await brings(who, content); await spend(who, 90); assert.deepEqual(await wallet(who), [0, 100, 0]); return { who, content }; };
  {
    const { who, content } = await spent900();
    assert.equal(await sends("REFUND", refunded(content, 100, now + 2000)), "DONE");
    assert.deepEqual(await wallet(who), [0, 0, 900], "bought 1000, spent 900, all of it given back: 900 owed");
    const history = await entries(who);
    await sends("REFUND", refunded(content, 100, now + 2000));
    await sends("REFUND", refunded(content, 50, now + 1000));
    await brings(who, content);
    assert.deepEqual([await wallet(who), await entries(who)], [[0, 0, 900], history], "the same refund again, an older one of half, the first purchase again");
    assert.deepEqual([(await book(who, 1)).reason, (await who.billing.billing()).owedCredits], ["WALLET", 900], "nothing to spend");
    assert.deepEqual(await shown(who), { available: 0, daily: [0, 0], list: [["REFUND", -1000], ["USE", -900], ["PURCHASE", 1000]] }, "the refund counts whole, also what had been spent of it");
    assert.deepEqual((({ wallet: w, entries: e }) => [w.owedCredits, e[0].kind, e[0].paid, e[0].owed])(await admin("owner_wallet", who.owner)), [900, "REFUND", -100, 900]);
    await sends("REFUND_REVERSED", refunded(content, 0, now + 4000));
    assert.deepEqual(await wallet(who), [0, 100, 0], "Apple took the refund back");
    // Given back once more; the reversal between the two comes last.
    await sends("REFUND", refunded(content, 100, now + 9000));
    await sends("REFUND_REVERSED", refunded(content, 0, now + 6000));
    assert.deepEqual(await wallet(who), [0, 0, 900]);
    // What they buy next pays the debt first.
    await brings(who, buys(who, { productId: SMALL }));
    assert.deepEqual(await wallet(who), [0, 100, 0]);
    assert.deepEqual((({ available, list }) => [available, list[0]])(await shown(who)), [100, ["PURCHASE", 1000]], "paying off what is owed is no line of its own");
    // So does a gift, without being taken: it cannot be spent while as much is owed.
    await sends("REFUND", refunded(content, 0, now + 10_000));
    assert.deepEqual(await wallet(who), [0, 1100, 0]);
  }
  {
    const { who, content } = await spent900();
    await sends("REFUND", refunded(content, 40, now + 2000));
    assert.deepEqual(await wallet(who), [0, 0, 300], "40 %: 400 of 1000, 100 were left");
    await sends("REFUND", refunded(content, 70, now + 3000));
    assert.deepEqual(await wallet(who), [0, 0, 600], "a second part of the same purchase counts too");
    await admin("wallet_adjust", who.owner, 700, "补偿", randomUUID());
    assert.deepEqual([(await book(who, 11)).reason, (await book(who, 10)).decision], ["WALLET", "RESERVED"], "of 700 given 600 are owed");
  }
  {
    // A refund while a reply holds the credits: in the end only what the reply really cost is owed.
    const who = await person(), content = buys(who, { productId: SMALL });
    await brings(who, content);
    const running = await book(who, 90);
    await sends("REFUND", refunded(content, 100, now + 2000));
    assert.deepEqual(await wallet(who), [0, 0, 900]);
    await who.chat.settle(running.transactionId, 100, 100, 20, true);
    assert.deepEqual(await wallet(who), [0, 0, 200]);
    // Two servers at once, as during a deploy, with a reply being booked and settled in between.
    const busy = await person(), charge = buys(busy, { productId: SMALL });
    await brings(busy, charge);
    const call = await book(busy, 50);
    await Promise.all([...Array.from({ length: 6 }, () => sends("REFUND", refunded(charge, 100, now + 2000))), ...Array.from({ length: 4 }, () => brings(busy, refunded(charge, 100, now + 2000))),
      busy.chat.settle(call.transactionId, 100, 100, 30, true), book(busy, 10)]);
    const open = (await pool.query("select compute_tx from companion_private.wallet_holds where owner_id = $1", [busy.owner])).rows;
    for (const { compute_tx } of open) await busy.chat.settle(compute_tx as string, 0, 0, 0, false);
    assert.deepEqual([await wallet(busy), (await entries(busy)).filter(kind => kind === "PURCHASE").length], [[0, 0, 300], 1]);
  }
  {
    // The account is closed; Apple gives the money back afterwards.
    const { who, content } = await spent900();
    await pool.query("update public.owners set status = 'DELETED', closed_at = now() where id = $1", [who.owner]);
    assert.equal(await sends("REFUND", refunded(content, 100, now + 2000)), "DONE");
    assert.deepEqual(await wallet(who), [0, 0, 900]);
    await assert.rejects(who.billing.billing(), code("FORBIDDEN"));
    // Off is off for what is offered and spent, not for a refund: sales are off here, and the wallet too now.
    const { who: other, content: theirs } = await spent900();
    await pool.query("update companion_private.wallet_policy set enabled = false");
    assert.equal((await admin("billing")).policy.sales, false);
    await sends("REFUND", refunded(theirs, 100, now + 2000));
    assert.deepEqual(await wallet(other), [0, 0, 900]);
    await pool.query("update companion_private.wallet_policy set enabled = true");
    await assert.rejects(admin("wallet_policy_set", true, 0, 20, 0, "一分钱换多一点"), /credits were sold at this rate/, "what bought credits are worth does not change");
    await admin("wallet_policy_set", true, 0, 10, 0, "别的照样能改");
  }
  passed("a refund is what it is now: twice, late, in parts, taken back, during a reply or after the account was closed");

  // ---- the test environment ----
  {
    const tester = await person(), test = (fields: Json = {}) => buys(tester, { productId: SMALL, environment: "Sandbox", ...fields }), content = test();
    assert.deepEqual([await sends("ONE_TIME_CHARGE", content), await brings(tester, content), await wallet(tester)], ["TEST_ONLY", { status: "TEST_ONLY", finish: false }, [0, 0, 0]], "noted, nothing given");
    const month = test({ productId: "test.plus.month", expiresDate: now + 30 * DAY });
    assert.equal((await brings(tester, month)).status, "TEST_ONLY");
    assert.equal((await tester.billing.billing()).membership, null);
    await assert.rejects(admin("billing_policy_set", false, 500, false, 24, [randomUUID()], 2, "没有这个人"), /owner not found/);
    await admin("billing_policy_set", false, 500, false, 24, [tester.owner], 2, "审核账号");
    assert.deepEqual([await brings(tester, content), await wallet(tester), await entries(tester)], [{ status: "DONE", finish: true }, [1000, 0, 0], ["GRANT"]], "on the list: as a gift, no income");
    assert.equal((await tester.billing.billing()).membership?.plan, "test.plus");
    await sends("REFUND", refunded(content, 30, now + 2000));
    assert.deepEqual(await wallet(tester), [700, 0, 0]);
    // The same number is another charge in the real environment.
    await brings(tester, { ...content, environment: "Production" });
    assert.deepEqual(await wallet(tester), [700, 1000, 0]);
    await admin("billing_policy_set", false, 500, false, 24, [], 2, "先不要");
  }
  passed("a purchase in the store's test environment is given only to the accounts on the list, and as a gift");

  // ---- memberships ----
  const plusOf = async (who: Person) => { const m = (await who.billing.billing()).membership; return m === null ? null : [m.plan, m.state, m.autoRenew]; };
  const month = (who: Person, from: number, fields: Json = {}) => buys(who, { productId: "test.plus.month", type: "Auto-Renewable Subscription", purchaseDate: from, expiresDate: from + 30 * DAY, signedDate: from + 100, ...fields });
  {
    const who = await person(), start = now - 5 * DAY, content = month(who, start), said = (type: string, status: number, at: number, renewal: Json = {}, about = content) =>
      sends(type, about, { status, signedDate: at, renewal: { renewalDate: start + 30 * DAY, ...renewal } });
    assert.equal((await brings(who, content)).status, "DONE");
    assert.deepEqual([await plusOf(who), await wallet(who)], [["test.plus", "ACTIVE", undefined], [0, 0, 0]], "no credits: a member has a larger quota");
    await said("DID_CHANGE_RENEWAL_STATUS", 1, now - 3 * DAY, { autoRenewStatus: 0 });
    assert.deepEqual(await plusOf(who), ["test.plus", "ACTIVE", false], "cancelled: a member until the end");
    await said("EXPIRED", 2, now - 4 * DAY);
    assert.deepEqual(await plusOf(who), ["test.plus", "ACTIVE", false], "an older word that comes late");
    await said("DID_FAIL_TO_RENEW", 3, now - 2 * DAY);
    assert.equal(await plusOf(who), null, "the store tries to charge again, without grace");
    await said("DID_FAIL_TO_RENEW", 4, now - 2 * DAY + 1, { gracePeriodExpiresDate: now + DAY, renewalDate: now - 2 * DAY });
    assert.deepEqual(await plusOf(who), ["test.plus", "GRACE", true]);
    await brings(who, content); // what StoreKit still has of the first month
    assert.deepEqual(await plusOf(who), ["test.plus", "GRACE", true]);
    // The renewal: the App may bring it before Apple does, and a refund of the month before does not end it.
    const second = month(who, now - DAY, { originalTransactionId: content.transactionId });
    await brings(who, second);
    assert.deepEqual(await plusOf(who), ["test.plus", "ACTIVE", undefined]);
    await brings(who, refunded(content, 100, now));
    await said("REFUND", 1, now, { renewalDate: now + 29 * DAY }, refunded(content, 100, now));
    assert.deepEqual(await plusOf(who), ["test.plus", "ACTIVE", true]);
    assert.equal((await one("select count(*)::int as n from companion_private.billing_purchases where owner_id = $1", [who.owner])).n, 2, "a renewal is a charge of its own");
    await said("REFUND", 5, now + 1000, { renewalDate: now + 29 * DAY }, refunded(second, 100, now + 1000));
    assert.equal(await plusOf(who), null, "given back: over at once");
    // Its end alone ends it, a day later than it says (the renewal may be on its way).
    const old = await person();
    await brings(old, month(old, now - 30.5 * DAY));
    assert.deepEqual(await plusOf(old), ["test.plus", "ACTIVE", undefined]);
    await admin("billing_policy_set", false, 500, false, 6, [], 2, "少等一会儿");
    assert.equal(await plusOf(old), null);
    await admin("billing_policy_set", false, 500, false, 24, [], 2, "改回来");
  }
  {
    // Another plan of the same subscription: from the year they had to a month of a higher one. That the year
    // was taken back, and a refund of what came before, change nothing of it.
    const mover = await person(), year = month(mover, now - 3 * DAY, { expiresDate: now + 360 * DAY });
    await brings(mover, year);
    const higher = month(mover, now - 2 * DAY, { productId: "test.pro.month", originalTransactionId: year.transactionId });
    await brings(mover, higher);
    await brings(mover, refunded(year, 90, now - DAY));
    assert.deepEqual(await plusOf(mover), ["test.pro", "ACTIVE", undefined]);
    await sends("REFUND", refunded(year, 90, now), { status: 1, signedDate: now, renewal: { productId: "test.pro.month", renewalDate: now + 28 * DAY } });
    assert.deepEqual([await plusOf(mover), (await one("select expires_at from companion_private.billing_memberships where owner_id = $1", [mover.owner])).expires_at], [["test.pro", "ACTIVE", true], new Date(now + 28 * DAY)]);
  }
  {
    // Two at once: the higher plan counts; one given back leaves the other. And one phone, two accounts.
    const who = await person(), plus = month(who, now - DAY), pro = month(who, now - DAY, { productId: "test.pro.month" });
    await brings(who, pro); await brings(who, plus);
    assert.deepEqual(await plusOf(who), ["test.pro", "ACTIVE", undefined]);
    await sends("REFUND", refunded(pro, 100, now), { status: 5, renewal: {} });
    assert.deepEqual(await plusOf(who), ["test.plus", "ACTIVE", undefined]);
    const next = await person(), again = month(next, now, { originalTransactionId: plus.transactionId });
    assert.equal((await brings(who, again)).status, "OTHER_ACCOUNT");
    assert.deepEqual([await plusOf(who), await plusOf(next)], [null, ["test.plus", "ACTIVE", undefined]], "subscribed again from another account: it is that one's now");
    // A renewal that names nobody goes to whom the subscription belongs.
    const nameless = month(next, now + 1000, { originalTransactionId: plus.transactionId, appAccountToken: undefined });
    assert.deepEqual([await sends("DID_RENEW", nameless, { status: 1, renewal: {} }), (await one("select owner_id from companion_private.billing_purchases where transaction_id = $1", [nameless.transactionId])).owner_id], ["DONE", next.owner]);
    // The first account's old month is given back: it is still the other one's, who paid for the newest.
    await sends("REFUND", refunded(plus, 100, now + 2000), { status: 1, signedDate: now + 2000, renewal: { renewalDate: now + 30 * DAY } });
    assert.deepEqual([await plusOf(who), await plusOf(next)], [null, ["test.plus", "ACTIVE", true]]);
    // The same when that refund is the first we hear of the subscription.
    const before = await person(), after = await person(), gone = month(before, now - 60 * DAY), newest = month(after, now - 5 * DAY, { originalTransactionId: gone.transactionId });
    await sends("REFUND", refunded(gone, 100, now), { status: 1, signedDate: now, renewal: { renewalDate: now + 25 * DAY } });
    await brings(after, newest);
    assert.deepEqual([await plusOf(before), await plusOf(after)], [null, ["test.plus", "ACTIVE", true]]);
    // Bought outside the App, and claimed later, when it had been renewed once: nothing of it waits any more.
    const outside = await person(), offer = month(outside, now - 31 * DAY, { appAccountToken: undefined }), renewed = month(outside, now - DAY, { appAccountToken: undefined, originalTransactionId: offer.transactionId });
    const unclaimed = async () => ((await admin("billing")).waiting as Json[]).filter(w => [offer.transactionId, renewed.transactionId].includes(w.transactionId)).length;
    for (const charge of [offer, renewed]) assert.equal(await sends("DID_RENEW", charge, { status: 1, signedDate: (charge.signedDate as number) + 1, renewal: {} }), "NO_OWNER");
    assert.equal(await unclaimed(), 2);
    await brings(outside, renewed);
    assert.deepEqual([await plusOf(outside), await unclaimed()], [["test.plus", "ACTIVE", true], 0]);
    // Credits under a member's product, or the other way round: set up wrong, so it waits.
    assert.equal((await brings(who, buys(who, { productId: "test.plus.month" }))).status, "NOT_READY");
    // Credits the store sells as something that is restored: every restore would be credits again.
    assert.equal((await brings(who, buys(who, { productId: SMALL, type: "Non-Consumable" }))).status, "NOT_READY");
    assert.equal((await brings(who, buys(who, { productId: SMALL, expiresDate: now + DAY }))).status, "NOT_READY");
  }
  {
    // Renewed some hours before the new period begins, and given back before it does; signed in the same moment as the notice.
    const who = await person(), first = month(who, now - 31 * DAY), start = now - HOUR, second = month(who, start, { originalTransactionId: first.transactionId, signedDate: start - 10 * HOUR });
    await brings(who, first);
    await sends("DID_RENEW", second, { status: 1, signedDate: start - 10 * HOUR, renewal: {} });
    assert.deepEqual(await plusOf(who), ["test.plus", "ACTIVE", true]);
    await brings(who, { ...second, signedDate: start - 8 * HOUR });
    assert.deepEqual(await plusOf(who), ["test.plus", "ACTIVE", true], "the App brings what is known: nothing new");
    await sends("REFUND", refunded(second, 100, start - 5 * HOUR), { status: 5, signedDate: start - 5 * HOUR, renewal: {} });
    assert.equal(await plusOf(who), null);
  }
  passed("a membership follows what the store said last: cancelled, renewed, in grace, given back, moved to another account");

  // ---- what a reply is paid with: the day's quota, a member's quota, credits ----
  {
    await quota(2, 100, 3, 100);
    const who = await person();
    await brings(who, buys(who, { productId: SMALL }));
    const paidWith = async (cost = 1, background = false) => { const call = await book(who, cost, background); if (call.decision !== "RESERVED") return call.reason;
      const credits = await held(call.transactionId); await who.chat.settle(call.transactionId, 100, 100, cost, true); return credits ? "CREDITS" : "QUOTA"; };
    assert.deepEqual([await paidWith(), await paidWith(), await paidWith(), await wallet(who)], ["QUOTA", "QUOTA", "CREDITS", [0, 990, 0]], "with the wallet on, the day's two free replies come first");
    // Members have more of the day, from the moment they are; what credits paid for does not use it up.
    const content = month(who, now - DAY);
    await brings(who, content);
    assert.deepEqual([await paidWith(), await paidWith(), await paidWith(), await wallet(who)], ["QUOTA", "QUOTA", "CREDITS", [0, 980, 0]], "four a day as a member");
    assert.deepEqual((await shown(who)).daily, [4, 6], "four of the day's free calls are used; the two that credits paid for are not among them");
    await admin("wallet_freeze", who.owner, true, "账号可能被盗");
    assert.equal(await paidWith(), "FROZEN");
    await assert.rejects(admin("wallet_freeze", who.owner, true, "再来一次"), /wallet already in that state/);
    await admin("wallet_freeze", who.owner, false, "本人确认了");
    assert.equal(await paidWith(), "CREDITS");
    // A stolen account does not spend everything in a day.
    await admin("billing_policy_set", false, 5, false, 24, [], 2, "少一点");
    assert.deepEqual([await paidWith(3), await paidWith(2), await paidWith(1)], ["CREDIT_LIMIT", "CREDITS", "CREDIT_LIMIT"], "three cents of the five are spent");
    await admin("billing_policy_set", false, 500, false, 24, [], 2, "改回来");
    // What nobody waits for: gifts yes, bought credits only when the operators say so, and the floor stays.
    assert.equal(await paidWith(1, true), "WALLET");
    await admin("wallet_adjust", who.owner, 20, "送一点", randomUUID());
    assert.deepEqual([await paidWith(1, true), await paidWith(2, true)], ["CREDITS", "WALLET"]);
    await admin("billing_policy_set", false, 500, true, 24, [], 2, "也可以");
    assert.equal(await paidWith(2, true), "CREDITS");
    await admin("billing_policy_set", false, 500, false, 24, [], 2, "改回来");
    // The wallet off: a member's quota is all there is, and it follows the membership at once.
    await pool.query("update companion_private.wallet_policy set enabled = false");
    const member = await person(), theirs = month(member, now - DAY), reply = async () => (await book(member, 1)).reason ?? "RESERVED";
    assert.deepEqual([await reply(), await reply(), await reply()], ["RESERVED", "RESERVED", "BUDGET_EXHAUSTED"]);
    await brings(member, theirs);
    assert.deepEqual([await reply(), await reply(), await reply()], ["RESERVED", "RESERVED", "BUDGET_EXHAUSTED"], "four as a member, the same day");
    assert.equal(await wallet(member).then(w => w.join()), "0,0,0");
    await sends("REFUND", refunded(theirs, 100, now), { status: 5, renewal: {} });
    const budget = () => one("select max_model_calls as calls, max_cost_minor::int as cost from public.compute_budgets where owner_id = $1", [member.owner]);
    assert.deepEqual(await budget(), { calls: 2, cost: 100 }, "given back: as everybody again");
    // A plan the operators change: its members have it the same day.
    await brings(member, month(member, now - HOUR));
    assert.deepEqual(await budget(), { calls: 4, cost: 100 });
    await admin("billing_plan_set", "test.plus", "测试会员", 1, 5, 110, 6, 100, null, null, "多一点");
    assert.deepEqual([await budget(), await reply(), await reply()], [{ calls: 5, cost: 110 }, "RESERVED", "BUDGET_EXHAUSTED"]);
    await admin("billing_plan_set", "test.plus", "测试会员", 1, 1, 90, 1, 1, 0, 0, "填得比免费的少");
    assert.deepEqual([await budget(), await one("select (q).owner_daily_calls as calls, (q).daily_voice > 0 as voice from (select companion_private.owner_quota($1) as q) x", [member.owner])],
      [{ calls: 2, cost: 100 }, { calls: 3, voice: true }], "who pays never has less than who does not");
    await admin("billing_plan_set", "test.plus", "测试会员", 1, 4, 100, 6, 100, null, null, "改回来");
    // Where a plan says nothing it is as for everybody.
    const pro = await person();
    await brings(pro, month(pro, now - DAY, { productId: "test.pro.month" }));
    assert.deepEqual(await one("select (q).daily_calls, (q).owner_daily_calls, (q).owner_daily_cost_minor::int as cost, (q).daily_voice, (q).daily_images from (select companion_private.owner_quota($1) as q) x", [pro.owner]),
      { daily_calls: 9, owner_daily_calls: 3, cost: 100, daily_voice: 77, daily_images: 88 });
    // Voice messages and pictures too.
    await pool.query("update companion_private.chat_quota set daily_images = 0");
    const picture = async (whose: Person) => {
      const { id } = await whose.chat.open([whose.companion], null, keyHash()) as { id: string }, path = `chat/${randomUUID()}.jpg`;
      await pool.query("insert into storage.objects(bucket_id, name, owner_id) values ('media', $1, $2)", [path, whose.subject]);
      return (await whose.chat.send(id, "", [], keyHash(), [{ path }]) as { message: { body: string } }).message.body;
    };
    assert.equal(await picture(pro), "[图片]");
    await assert.rejects(picture(member), /image limit reached/);
    assert.deepEqual([(await pro.chat.voiceLeft()).companion, (await member.chat.voiceLeft()).companion], [77, saved.quota.daily_voice]);
    // A reply that began before the day did: what comes back of its credits is yesterday's, not more of today used up.
    await quota(5, 100, 5, 100);
    await pool.query("update companion_private.wallet_policy set enabled = true");
    const early = await person(), began = randomUUID();
    await admin("wallet_adjust", early.owner, 1000, "送一点", randomUUID());
    await pool.query(`insert into companion_private.wallet_entries(owner_id, kind, request_id, purpose, companion_id, delta_free, delta_paid, price_version, created_at)
      values ($1, 'HOLD', $2, 'CHAT', $3, -600, 0, 'credits/10-per-cent', date_trunc('day', now() at time zone 'UTC') at time zone 'UTC' - interval '1 second')`, [early.owner, began, early.companion]);
    await pool.query("select companion_private.wallet_book($1, 'RELEASE', $2, 590, 0, 'CHAT', $3, 'credits/10-per-cent')", [early.owner, began, early.companion]);
    const morning = await book(early, 50);
    assert.deepEqual([morning.decision, await held(morning.transactionId)], ["RESERVED", false], "half of the day's 100 cents, and none of it is used");
    await pool.query("update companion_private.wallet_policy set enabled = false");
  }
  passed("a reply takes the day's quota first, a member's is larger, and credits come last and only so much a day");

  // ---- two servers at once, everything in any order, over and over ----
  {
    const other = createPgPool(connectionString), second = new PgOwnerExecutor(other, null), people = await Promise.all(Array.from({ length: 4 }, person));
    // The same Owners at the other server (another process has a pool of its own, as this one).
    const there = new Map(people.map(who => [who, new PostgresBillingAdapter(new PgOwnerExecutor(other, who.subject))]));
    let seed = 20261225;
    const chance = (n: number) => { seed = (seed * 1664525 + 1013904223) >>> 0; return Math.floor(seed / 2 ** 32 * n); };
    const jobs: (() => Promise<unknown>)[] = [], due = new Map(people.map(who => [who, 0]));
    try {
      for (let i = 0; i < 24; i += 1) {
        const who = people[i % people.length]!, content = buys(who, { productId: SMALL, signedDate: now - 100_000 }), words = [content];
        // Some are given back in part or whole, some of those reversed; the word signed last is what holds.
        for (const [n, percent] of [100, 40, 0].slice(0, chance(4)).entries()) words.push(refunded(content, percent, now - 50_000 + (n * 7 + i) % 3 * 1000 + n));
        const last = words.reduce((a, b) => (a.signedDate as number) > (b.signedDate as number) ? a : b);
        due.set(who, due.get(who)! + 1000 - (last.revocationPercentage as number | undefined ?? 0) / 100);
        for (const word of words) {
          const signed = notice(signer, "REFUND", word), jws = signer.jws(word), one = people[chance(4)]!;
          for (const door of [server, second]) jobs.push(() => takeNotice(door, store.notice(signed)));
          jobs.push(() => one.billing.submit(store.purchase(jws)), () => there.get(one)!.submit(store.purchase(jws)));
        }
      }
      const spent = people.map(who => async () => { const call = await book(who, 20); if (call.decision !== "RESERVED") return; await who.chat.settle(call.transactionId, 100, 100, 7, true); due.set(who, due.get(who)! - 70); });
      await quota(0, 0, 0, 0);
      await pool.query("update companion_private.wallet_policy set enabled = true");
      const order = [...jobs, ...spent, ...spent].map(job => ({ job, at: chance(1e9) })).sort((a, b) => a.at - b.at).map(x => x.job);
      await Promise.all(Array.from({ length: 12 }, async () => { for (let job = order.pop(); job !== undefined; job = order.pop()) await job(); }));
      for (const who of people) { const [free, paid, owed] = await wallet(who); assert.deepEqual([free, paid - owed, Math.min(paid, owed)], [0, due.get(who), 0], "bought, less given back, less spent"); }
      // The same notice five hundred times is one line and one purchase.
      const lucky = people[0]!, [, had] = await wallet(lucky), flood = store.notice(notice(signer, "ONE_TIME_CHARGE", buys(lucky, { productId: SMALL }), { id: `flood-${lucky.owner}` }));
      const answers = await Promise.all(Array.from({ length: 500 }, (_, i) => takeNotice(i % 2 === 0 ? server : second, flood)));
      assert.deepEqual([new Set(answers), (await wallet(lucky))[1] - had, (await one("select count(*)::int as n from companion_private.billing_events where event_id = $1", [`flood-${lucky.owner}`])).n],
        [new Set(["DONE"]), 1000 - Math.min(1000, Math.max(0, -due.get(lucky)!)), 1]);
      await pool.query("update companion_private.wallet_policy set enabled = false");
    } finally { await other.end(); }
    // Every wallet of the whole suite adds up; one that does not is named, also when it is what is owed.
    const checked = async () => ((await admin("cost_checks", `${new Date().toISOString().slice(0, 7)}-01`)).wallets.mismatched as Json[]).filter(w => people.some(who => who.owner === w.ownerId)).map(w => [w.owedCredits - w.ledgerOwed, w.paidCredits - w.ledgerPaid]);
    assert.deepEqual(await checked(), []);
    await pool.query("update companion_private.wallets set owed_credits = owed_credits + 5 where owner_id = $1", [people[1]!.owner]);
    assert.deepEqual(await checked(), [[5, 0]]);
    await pool.query("update companion_private.wallets set owed_credits = owed_credits - 5 where owner_id = $1", [people[1]!.owner]);
  }
  passed("two servers at once, everything twice and in any order: a wallet is what was bought, less given back, less spent");

  // ---- the console ----
  {
    const who = await person();
    for (const at of [1, 2]) { const content = buys(who, { productId: SMALL }); await brings(who, content); await sends("REFUND", refunded(content, 100, Date.now() + at * 1000)); }
    const page = await admin("billing");
    assert.deepEqual((page.refunders as Json[]).filter(r => r.ownerId === who.owner), [{ ownerId: who.owner, displayName: "Billing", refunds: 2 }]);
    assert.ok((page.products as Json[]).find(p => p.code === SMALL)!.sold > 5 && (page.plans as Json[]).find(p => p.code === "test.plus")!.members > 0);
    const theirs = await admin("owner_billing", who.owner);
    assert.deepEqual([theirs.wallet.paidCredits, theirs.plan, theirs.memberships, theirs.purchases.length, theirs.purchases[0].refundedPercent, typeof theirs.purchases[0].grantedAt], [0, null, [], 2, 100, "string"]);
    assert.equal(await admin("owner_billing", randomUUID()), null);
    await assert.rejects(admin("billing_product_set", SMALL, "MEMBERSHIP", null, "test.plus", true, "换一种"), /product already sold/);
    await assert.rejects(admin("billing_product_set", "test.new", "MEMBERSHIP", null, "nothing", true, "没有这一档"), /plan not found/);
    await assert.rejects(admin("billing_product_set", "test.new", "CREDITS", null, null, true, "没写几积分"), code("23514"));
    await assert.rejects(admin("billing_product_set", SMALL, "CREDITS", 2000, null, true, " "), /reason/);
    await admin("billing_product_set", SMALL, "CREDITS", 2000, null, false, "多给一点");
    const later = await person();
    await brings(later, buys(later, { productId: SMALL }));
    await brings(ann, crowd);
    assert.deepEqual([await wallet(later), (await one("select credits::int as n from companion_private.billing_purchases where transaction_id = $1", [crowd.transactionId])).n], [[0, 2000, 0], 2000], "only what is bought from now on");
    const log = (await pool.query("select action, target_id, detail from companion_private.admin_log where operator = $1 and action like 'BILLING_%' or operator = $1 and action like 'WALLET_%FREEZE' order by id", [LOGIN])).rows as Json[];
    assert.deepEqual([...new Set(log.map(l => l.action))].sort(), ["BILLING_PLAN", "BILLING_POLICY", "BILLING_PRODUCT", "WALLET_FREEZE", "WALLET_UNFREEZE"]);
    assert.deepEqual(log.filter(l => l.action === "BILLING_PRODUCT").at(-1)!.detail, { kind: "CREDITS", credits: 2000, plan: null, onSale: false, before: { kind: "CREDITS", credits: 1000, plan: null, onSale: true } });
    // Nobody else gets at any of it: the App's own role, the API server, a 客服.
    const doors = ["public.billing_get()", "public.billing_submit(jsonb)", "public.billing_notice(jsonb,jsonb,jsonb)"], consoleOnly = ["companion_admin.billing()", "companion_admin.owner_billing(uuid)",
      "companion_admin.wallet_freeze(uuid,boolean,text)", "companion_admin.billing_product_set(text,text,bigint,text,boolean,text)", "companion_private.billing_record(jsonb,uuid)"];
    const may = async (role: string, fns: string[]) => (await one("select bool_or(has_function_privilege($1, f, 'EXECUTE')) as r from unnest($2::text[]) f", [role, fns])).r;
    for (const role of ["anon", "authenticated", "companion_support", "companion_admin"]) assert.equal(await may(role, doors), false, role);
    for (const role of ["anon", "authenticated", "companion_support", "companion_api"]) assert.equal(await may(role, consoleOnly), false, role);
    for (const table of ["billing_plans", "billing_products", "billing_policy", "billing_purchases", "billing_memberships", "billing_events"]) {
      for (const role of ["anon", "authenticated", "companion_api", "companion_admin", "companion_support"]) {
        assert.equal((await one("select has_table_privilege($1, $2, 'SELECT') or has_table_privilege($1, $2, 'INSERT') as r", [role, `companion_private.${table}`])).r, false, `${role} ${table}`);
      }
    }
    assert.equal(transaction().length, 16);
  }
  passed("the console shows and sets what is sold with a reason, and the database lets nobody else near it");
} finally {
  const { quota: q, cap, wallet: w } = saved;
  await quota(q.daily_calls, q.daily_cost_minor, q.owner_daily_calls, q.owner_daily_cost_minor).catch(() => undefined);
  await pool.query("update companion_private.chat_quota set daily_images = $1", [q.daily_images]).catch(() => undefined);
  await pool.query("update companion_private.platform_spend_cap set enabled = $1, daily_cost_minor = $2", [cap.enabled, cap.daily_cost_minor]).catch(() => undefined);
  await pool.query("update companion_private.wallet_policy set enabled = $1, welcome_credits = $2, credits_per_cent = $3, background_floor = $4",
    [w.enabled, w.welcome_credits, w.credits_per_cent, w.background_floor]).catch(() => undefined);
  await pool.query("update companion_private.billing_policy set sales = false, credit_daily_cost_minor = 500, background_paid = false, late_hours = 24, test_owners = '{}', refunds_to_show = 2").catch(() => undefined);
  await pool.query("update companion_private.billing_products set on_sale = false").catch(() => undefined);
  http.closeAllConnections();
  await new Promise(resolve => http.close(resolve));
  await operator.end().catch(() => undefined);
  await pool.query(`drop owned by ${LOGIN}`).catch(() => undefined);
  await pool.query(`drop role if exists ${LOGIN}`).catch(() => undefined);
  await pool.end();
}
console.log(`Billing integration: ${groups} groups passed.`);
