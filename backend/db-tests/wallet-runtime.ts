import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { createMobileDevHttpServer } from "../src/dev/mobile-http-server.ts";
import { createPgPool, PgOwnerExecutor } from "../src/persistence/postgres/index.ts";
import { PostgresChatAdapter } from "../src/chat/postgres.ts";
import { ChatCatalog } from "../src/chat/models.ts";
import { PlatformChatModel } from "../src/chat/platform.ts";
import type { ModelResult } from "../src/connections/completion.ts";
import type { ChatClaim } from "../src/chat/port.ts";
import type { Chat, DailyUse, Wallet, WalletEntryPage } from "../../contracts/chat.ts";

// The platform daily spend cap and the Owner wallet (migrations 0051 and 0160), through the real ledger.
const connectionString = process.env.DATABASE_URL;
if (!connectionString || process.env.COMPANION_SOCIAL_DEV_DATABASE !== "1") throw Error("Disposable seeded development database required.");
const pool = createPgPool(connectionString);
const A = { owner: "00000000-0000-0000-0000-0000000001a1", subject: "00000000-0000-0000-0000-0000000000a1", companion: "00000000-0000-0000-0000-0000000002a1" };
const server = createMobileDevHttpServer({ pool, ownerId: A.owner, ownerSubject: A.subject, bearerToken: "wallet-0" });
const port = new PostgresChatAdapter(new PgOwnerExecutor(pool, A.subject));
const keyHash = () => createHash("sha256").update(randomUUID()).digest("hex");
let groups = 0;
const passed = (name: string) => { groups += 1; console.log(`Wallet integration ${groups}: ${name}`); };
type Enabled = Extract<Wallet, { enabled: true }>;

const policyBefore = (await pool.query("select * from companion_private.wallet_policy")).rows[0];
const quotaBefore = (await pool.query("select daily_calls, owner_daily_calls from companion_private.chat_quota")).rows[0];
const capBefore = (await pool.query("select * from companion_private.platform_spend_cap")).rows[0];
const pricesBefore = (await pool.query("select * from companion_private.voice_prices")).rows[0];
try {
  const base = await new Promise<string>(resolve =>
    server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));
  const wallet = async () => {
    const response = await fetch(`${base}/v0/wallet`, { headers: { Authorization: "Bearer wallet-0" } });
    assert.equal(response.status, 200);
    return await response.json() as Wallet;
  };
  const list = async (cursor?: string) => {
    const response = await fetch(`${base}/v0/wallet/entries${cursor === undefined ? "" : `?cursor=${encodeURIComponent(cursor)}`}`, { headers: { Authorization: "Bearer wallet-0" } });
    assert.equal(response.status, 200);
    return await response.json() as WalletEntryPage;
  };
  const chatId = (await port.open([A.companion], null, keyHash()) as Chat).id;
  /** A fresh turn to book calls for: the Owner says something, the server claims the reply. */
  const turn = async (): Promise<ChatClaim> => {
    await port.send(chatId, "在吗", [], keyHash());
    return (await port.claim(chatId))!;
  };
  const finish = (t: ChatClaim) => port.finish(t.replyId, t.claimId, "ERROR", null);
  const book = (t: ChatClaim, costMinor: number, purpose: "REPLY" | "DECIDE" = "REPLY", step?: string) => port.reserve({
    replyId: t.replyId, claimId: t.claimId, purpose, provider: "wallet-test", model: "m-wallet", pricingVersion: "test/1",
    inputTokens: 100, outputTokens: 100, costMinor, traceId: t.replyId, ...(step === undefined ? {} : { step }),
  });
  const entries = async () => (await pool.query(
    "select kind, delta_free::int as free, delta_paid::int as paid from companion_private.wallet_entries where owner_id = $1 order by id", [A.owner])).rows;
  const setCredits = (free: number, paid: number) => pool.query(
    "update companion_private.wallets set free_credits = $2, paid_credits = $3 where owner_id = $1", [A.owner, free, paid]);

  // ---- off by default: nothing held, nothing created ----
  // How much of the free day is left: all the Owner's Companions together, until the next UTC midnight.
  const freeDay = async () => await wallet() as { enabled: boolean; daily: DailyUse };
  const day = await freeDay();
  const midnight = new Date(); midnight.setUTCHours(24, 0, 0, 0);
  assert.deepEqual([Object.keys(day), day.enabled, day.daily.maxCalls, Date.parse(day.daily.resetsAt)], [["daily", "enabled"], false, 600, midnight.getTime()]);
  let t = await turn();
  const free = await book(t, 5);
  assert.equal(free.decision, "RESERVED");
  if (free.decision === "RESERVED") await port.settle(free.transactionId, 100, 100, 3, true);
  await finish(t);
  assert.equal((await freeDay()).daily.usedCalls, day.daily.usedCalls + 1);
  await pool.query("update companion_private.chat_quota set owner_daily_cost_minor = 1");
  assert.equal((await freeDay()).daily.usedCalls, 600, "today's cost limit came first: nothing is left either");
  await pool.query("update companion_private.chat_quota set owner_daily_cost_minor = 200");
  assert.equal((await pool.query("select count(*)::int n from companion_private.wallets where owner_id = $1", [A.owner])).rows[0]!.n, 0);
  passed("while the wallet is off, calls are booked as before and no wallet exists");

  // ---- on: the day's quota first, then credits (what follows is about credits, so there is no quota left) ----
  await pool.query("update companion_private.wallet_policy set enabled = true, welcome_credits = 1000, credits_per_cent = 10, background_floor = 200");
  t = await turn();
  const first = await book(t, 5);
  assert.equal(first.decision, "RESERVED");
  assert.deepEqual([(await wallet() as Enabled).available, (await wallet() as Enabled).reserved], [1000, 0], "a reply within the day's quota takes no credits");
  if (first.decision === "RESERVED") await port.settle(first.transactionId, 100, 100, 5, true);
  await finish(t);
  assert.deepEqual((await entries()).map(e => e.kind), ["GRANT"]);
  await pool.query("update companion_private.chat_quota set owner_daily_calls = 0");

  // ---- the welcome gift once, a hold, the real cost charged ----
  const opened = await wallet() as Enabled;
  assert.deepEqual([opened.enabled, opened.state, opened.available, opened.freeCredits, opened.paidCredits, opened.reserved, opened.creditsPerCent],
    [true, "ACTIVE", 1000, 1000, 0, 0, 10]);
  assert.equal((await wallet() as Enabled).available, 1000, "the gift is granted once");
  t = await turn();
  const held = await book(t, 5);
  assert.equal(held.decision, "RESERVED");
  assert.deepEqual((await list()).items.map(e => [e.kind, e.purpose, e.credits, e.running, e.companion?.displayName]),
    [["USE", "CHAT", -50, true, "SampleCompanion"], ["GRANT", null, 1000, false, undefined]], "a call under way: what is held for it");
  const during = await wallet() as Enabled;
  assert.deepEqual([during.available, during.reserved], [950, 50]);
  if (held.decision === "RESERVED") {
    await port.settle(held.transactionId, 100, 100, 2, true);
    await port.settle(held.transactionId, 100, 100, 2, true); // already settled: nothing more
  }
  const after = await wallet() as Enabled;
  assert.deepEqual([after.available, after.reserved], [980, 0], "2 cents charged at 10 credits per cent");
  await finish(t);
  passed("welcome gift once; a call holds its reservation and is charged its real cost");

  // ---- failed or abandoned calls cost nothing ----
  t = await turn();
  const failing = await book(t, 5);
  if (failing.decision === "RESERVED") await port.settle(failing.transactionId, 100, 100, 5, false);
  const abandoned = await book(t, 4, "DECIDE");
  assert.equal(abandoned.decision, "RESERVED");
  assert.equal((await wallet() as Enabled).available, 940);
  await finish(t); // closes the unsettled call as abandoned
  assert.equal((await wallet() as Enabled).available, 980, "a failed and an abandoned call cost nothing");
  assert.deepEqual((await entries()).map(e => e.kind), ["GRANT", "HOLD", "RELEASE", "HOLD", "RELEASE", "HOLD", "RELEASE"]);
  const used = await list();
  assert.deepEqual([used.items.map(e => [e.kind, e.credits, e.running]), used.nextCursor], [[["USE", -20, false], ["GRANT", 1000, false]], null],
    "the Owner reads one line for each call that cost something");
  passed("failed and abandoned calls release every credit");

  // ---- fractions of a cent add up, per Owner; a step left open is closed when the next is booked ----
  await pool.query("delete from companion_private.cost_carry where owner_id = $1", [A.owner]); // what earlier suites left
  t = await turn();
  const booked: number[] = [];
  for (const step of ["a", "b", "c"]) {
    const small = await book(t, 1, "REPLY", step);
    assert.equal(small.decision, "RESERVED");
    if (small.decision !== "RESERVED") continue;
    await port.settle(small.transactionId, 100, 100, 0.4, true);
    booked.push((await pool.query(`select actual_cost_minor::int as cost from public.compute_ledger_entries
      where transaction_id = $1 order by sequence desc limit 1`, [small.transactionId])).rows[0]!.cost);
  }
  assert.deepEqual(booked, [0, 0, 1], "three calls of 0.4 cents are one cent");
  assert.equal((await wallet() as Enabled).available, 970, "and one cent is charged");
  assert.deepEqual((await pool.query("select minor::float8 as minor from companion_private.cost_carry where owner_id = $1", [A.owner])).rows,
    [{ minor: 0.2 }], "what is left stays with this Owner");
  const open = await book(t, 3, "REPLY", "d"); // its settlement never arrives
  assert.deepEqual([open.decision, (await wallet() as Enabled).available], ["RESERVED", 940]);
  const next = await book(t, 2, "REPLY", "e");
  assert.deepEqual([next.decision, (await wallet() as Enabled).available], ["RESERVED", 950], "the open step gave its hold back");
  if (open.decision === "RESERVED") {
    assert.deepEqual((await pool.query(`select status, outcome_code from public.compute_ledger_entries
      where transaction_id = $1 order by sequence desc limit 1`, [open.transactionId])).rows, [{ status: "FAILED", outcome_code: "CHAT_ABANDONED" }]);
  }
  await finish(t);
  assert.equal((await wallet() as Enabled).available, 970);
  passed("fractions of a cent add up per Owner; a step whose settlement never came is closed by the next booking");

  // ---- an answer nobody can use: written, and paid for by us ----
  const catalog = new ChatCatalog({ defaultModel: "m", decisionModel: null, providers: { "wallet-test": { kind: "openai-compatible", baseUrl: "https://llm.example/v1", apiKeyEnv: "K" } },
    models: [{ id: "m", name: "M", provider: "wallet-test", model: "m-wallet", tier: "STANDARD", inputPerMTok: 10, outputPerMTok: 10, enabled: true }] }, { K: "k" });
  const signal = new AbortController().signal, before = (await wallet() as Enabled).available;
  // 1500 + 1500 tokens at 10 dollars a million are 3 cents, 30 credits.
  const answers = (more: Partial<ModelResult>) => new PlatformChatModel(catalog, async () => ({ text: "写好了", inputTokens: 1_500, outputTokens: 1_500, refused: false, cutOff: false, ...more }));
  for (const [why, more] of [["cut off", { cutOff: true }], ["empty", { text: "" }], ["declined", { text: "", refused: true }]] as const) {
    t = await turn();
    await answers(more).reply(t, { port, signal }).catch(() => undefined);
    await finish(t);
    assert.equal((await wallet() as Enabled).available, before, why);
    assert.deepEqual((await pool.query(`select e.status, e.actual_cost_minor::int as cost from public.compute_ledger_entries e where e.transaction_id =
      (select x.id from public.compute_transactions x where x.owner_id = $1 order by x.created_at desc limit 1) order by e.sequence desc limit 1`, [A.owner])).rows, [{ status: "FAILED", cost: 3 }], "what it cost us is in the books");
  }
  t = await turn();
  assert.deepEqual(await answers({}).reply(t, { port, signal }), { messages: ["写好了"] });
  await finish(t);
  assert.equal((await wallet() as Enabled).available, before - 30, "one that is used is charged");
  await setCredits(970, 0);
  passed("a reply that was cut off, empty or declined costs the Owner no credits");

  // ---- too few credits, frozen, paid credits last, background floor ----
  await setCredits(30, 0);
  t = await turn();
  assert.deepEqual(await book(t, 4), { decision: "QUOTA", reason: "WALLET" });
  await setCredits(30, 20);
  const mixed = await book(t, 4);
  assert.equal(mixed.decision, "RESERVED");
  const mixedWallet = await wallet() as Enabled;
  assert.deepEqual([mixedWallet.freeCredits, mixedWallet.paidCredits], [0, 10], "free credits are spent first");
  if (mixed.decision === "RESERVED") await port.settle(mixed.transactionId, 100, 100, 1, true);
  const refunded = await wallet() as Enabled;
  assert.deepEqual([refunded.freeCredits, refunded.paidCredits], [20, 20], "the unused part goes back to paid credits first");
  await finish(t);
  const check = async (cost: number, background: boolean) =>
    (await pool.query("select companion_private.wallet_check($1, $2, $3) as r", [A.owner, cost, background])).rows[0]!.r;
  await setCredits(250, 0);
  assert.deepEqual([await check(5, false), await check(5, true), await check(6, true)], [null, null, "WALLET"],
    "background work leaves 200 credits for chat");
  await pool.query("update companion_private.wallets set state = 'FROZEN' where owner_id = $1", [A.owner]);
  t = await turn();
  assert.deepEqual(await book(t, 1), { decision: "QUOTA", reason: "FROZEN" });
  await pool.query("update companion_private.wallets set state = 'ACTIVE' where owner_id = $1", [A.owner]);
  await finish(t);
  passed("too few credits and frozen wallets refuse; free credits go first; background keeps a floor");

  // ---- the platform cap ----
  const spent = Number((await pool.query("select companion_private.platform_spent_today() as n")).rows[0]!.n);
  assert.ok(spent > 0, "today's calls count toward the cap");
  await pool.query("update companion_private.platform_spend_cap set enabled = true, daily_cost_minor = $1", [spent + 2]);
  t = await turn();
  assert.deepEqual(await book(t, 3), { decision: "DISABLED", reason: "PLATFORM_LIMIT" });
  const fits = await book(t, 2);
  assert.equal(fits.decision, "RESERVED", "exactly up to the cap is allowed");
  assert.equal(Number((await pool.query("select companion_private.platform_spent_today() as n")).rows[0]!.n), spent + 2, "a running call counts");
  await pool.query("update companion_private.platform_spend_cap set enabled = false");
  assert.equal((await book(t, 1, "DECIDE")).decision, "RESERVED", "no cap when it is off");
  await finish(t);
  passed("the platform cap counts reserved and settled cost over every Owner, and can be turned off");

  // ---- the day's quota, used up: with the wallet on credits pay, turned off it stops the Companion the same day ----
  const today = async () => (await pool.query(`select max_model_calls::int as calls, (reserved_calls + settled_calls)::int as used
    from public.compute_budgets where owner_id = $1 and companion_id = $2 and period_start <= now() and now() < period_end`, [A.owner, A.companion])).rows[0]!;
  const usedFree = (await today()).used - (await entries()).filter(e => e.kind === "HOLD").length;
  assert.ok(usedFree >= 2, "the calls no credits were held for");
  await setCredits(1000, 0);
  await pool.query("update companion_private.chat_quota set owner_daily_calls = 1000, daily_calls = $1", [usedFree + 1]);
  t = await turn();
  const within = await book(t, 1), past = await book(t, 1, "DECIDE");
  assert.deepEqual([within.decision, past.decision, (await wallet() as Enabled).reserved], ["RESERVED", "RESERVED", 10], "one call is left of the day; what credits paid for did not use it up. The next one takes credits");
  for (const call of [within, past]) if (call.decision === "RESERVED") await port.settle(call.transactionId, 100, 100, 1, true);
  await finish(t);
  await pool.query("update companion_private.wallet_policy set enabled = false");
  t = await turn();
  assert.deepEqual(await book(t, 1), { decision: "QUOTA", reason: "BUDGET_EXHAUSTED" }, "with the wallet off, the free daily budget stops it again, the same day");
  assert.equal((await today()).calls, usedFree + 1, "today's raised budget is back to the free limits");
  await finish(t);
  await pool.query("update companion_private.chat_quota set daily_calls = $1", [quotaBefore.daily_calls]);
  // Raised, as while the wallet is on: the next call without it puts the budget back to the quota.
  await pool.query("update public.compute_budgets set max_model_calls = 1000000 where owner_id = $1 and companion_id = $2 and period_start <= now() and now() < period_end", [A.owner, A.companion]);
  await pool.query("update companion_private.wallet_policy set enabled = true");
  passed("while the wallet is on, credits pay for what the day's quota does not cover; turned off, the quota is all there is, the same day");

  // ---- speech: the money of the day first, then credits, and none without either (migration 0170) ----
  await pool.query("update companion_private.voice_prices set speak_cents_per_million = 10000, hear_cents_per_hour = 60");
  const speaker = { subject: randomUUID(), owner: randomUUID() };
  await pool.query("insert into auth.users(id, email) values ($1, $2)", [speaker.subject, `wallet-${speaker.subject}@example.test`]);
  await pool.query("insert into public.owners(id, auth_user_id, display_name) values ($1, $2, 'Speaker')", [speaker.owner, speaker.subject]);
  const speech = new PostgresChatAdapter(new PgOwnerExecutor(pool, speaker.subject)), voice = () => speech.voiceLeft();
  const purse = async (more?: [free: number, paid: number, state?: string]) => {
    if (more) await pool.query("update companion_private.wallets set free_credits = $2, paid_credits = $3, state = $4 where owner_id = $1", [speaker.owner, more[0], more[1], more[2] ?? "ACTIVE"]);
    return (await pool.query("select free_credits::int as free, paid_credits::int as paid from companion_private.wallets where owner_id = $1", [speaker.owner])).rows[0];
  };
  const spoken = async () => (await pool.query("select delta_free::int as free, delta_paid::int as paid from companion_private.wallet_entries where owner_id = $1 and kind = 'USE' order by id", [speaker.owner])).rows;
  await pool.query("update companion_private.chat_quota set owner_daily_cost_minor = 20");
  assert.deepEqual(await voice(), { companion: 60, owner: 100 }, "before the first look at the wallet the welcome gift counts");
  assert.equal((await speech.wallet() as Enabled).available, 1000);
  await purse([50, 1000]);
  await speech.voiceUsed("SPEAK", 1_500); // 15 cents
  assert.deepEqual([await spoken(), await voice()], [[], { companion: 59, owner: 100 }], "within the day's 20 cents nothing is charged");
  await speech.voiceUsed("SPEAK", 700); // 2 of these 7 cents are over it
  assert.deepEqual([await spoken(), await purse()], [[{ free: -20, paid: 0 }], { free: 30, paid: 1000 }]);
  await speech.voiceUsed("SPEAK", 405); // 4.05 cents: 40.5 credits
  await speech.voiceUsed("HEAR", 3_000); // 0.05 cents: half a credit
  assert.deepEqual([await spoken(), await purse()], [[{ free: -20, paid: 0 }, { free: -30, paid: -10 }, { free: 0, paid: -1 }], { free: 0, paid: 989 }], "gifts first, whole credits, and the halves add up");
  assert.deepEqual((await pool.query("select credits::float8 as credits from companion_private.voice_carry where owner_id = $1", [speaker.owner])).rows, [{ credits: 0 }]);
  await speech.voiceUsed("SPEAK", 5_000, true);
  assert.equal((await purse()).paid, 989, "a sample is not theirs to pay");
  assert.deepEqual((await new PgOwnerExecutor(pool, speaker.subject).query<{ r: WalletEntryPage }>("select public.wallet_entries_list() as r", [])).rows[0]!.r.items.map(e => [e.kind, e.purpose, e.credits, e.running, e.companion]),
    [["USE", "VOICE", -1, false, null], ["USE", "VOICE", -40, false, null], ["USE", "VOICE", -20, false, null], ["GRANT", null, 1000, false, null]]);
  await purse([0, 72]);
  assert.deepEqual(await voice(), { companion: 57, owner: 99 }, "the longest voice message is 72 credits");
  await purse([0, 71]);
  assert.deepEqual(await voice(), { companion: 0, owner: 99 });
  await speech.voiceUsed("SPEAK", 5_000); // said meanwhile: 50 cents, and only 71 credits there
  assert.deepEqual([await purse(), await voice()], [{ free: 0, paid: 0 }, { companion: 0, owner: 0 }], "never below zero");
  assert.equal((await pool.query("select count(*)::int as n from companion_private.voice_usage where owner_id = $1 and not sample", [speaker.owner])).rows[0]!.n, 5, "and it is counted all the same");
  await purse([0, 500, "FROZEN"]);
  await speech.voiceUsed("HEAR", 60_000);
  assert.deepEqual([await purse(), await voice()], [{ free: 0, paid: 500 }, { companion: 0, owner: 0 }], "a frozen wallet pays for nothing");
  await purse([0, 500]);
  await pool.query("update companion_private.wallet_policy set enabled = false");
  await speech.voiceUsed("HEAR", 60_000);
  assert.deepEqual([await purse(), await voice()], [{ free: 0, paid: 500 }, { companion: 0, owner: 0 }], "switched off, nothing is charged, and the day's money is all there is");
  await pool.query("update companion_private.wallet_policy set enabled = true");
  await pool.query("update companion_private.chat_quota set owner_daily_cost_minor = 200");
  await pool.query("update companion_private.voice_prices set speak_cents_per_million = $1, hear_cents_per_hour = $2", [pricesBefore.speak_cents_per_million, pricesBefore.hear_cents_per_hour]);
  passed("speech: the day's money first, then credits up to what there is; without either a Companion writes and recordings wait");

  // ---- operators: cap, policy and credits, each logged ----
  const logged = async (action: string) => (await pool.query(
    "select detail from companion_private.admin_log where action = $1 order by id desc limit 1", [action])).rows[0]?.detail;
  await pool.query("select companion_admin.spend_cap_set(true, 1500, 'launch cap')");
  assert.deepEqual(await logged("SPEND_CAP"), { enabled: true, dailyCostMinor: 1500, before: { enabled: false, dailyCostMinor: spent + 2 } });
  await pool.query("select companion_admin.wallet_policy_set(true, 500, 20, 100, 'new prices')");
  const models = (await pool.query("select companion_admin.models() as m")).rows[0]!.m;
  assert.deepEqual([models.cap.dailyCostMinor, models.cap.enabled, models.wallet.creditsPerCent, models.wallet.welcomeCredits],
    [1500, true, 20, 500]);
  assert.equal((await wallet() as Enabled).priceVersion, "credits/20-per-cent");
  await setCredits(100, 0);
  assert.deepEqual((await pool.query("select companion_admin.wallet_adjust($1, 50, 'beta tester', gen_random_uuid()) as r", [A.owner])).rows[0]!.r,
    { freeCredits: 150, paidCredits: 0, credits: 50 });
  assert.deepEqual((await pool.query("select companion_admin.wallet_adjust($1, -1000, 'take back', gen_random_uuid()) as r", [A.owner])).rows[0]!.r,
    { freeCredits: 0, paidCredits: 0, credits: -150 }, "never below zero, and it says what was really taken");
  // What the operator sees before and after: the balance and its last movements, the newest first.
  const seen = (await pool.query("select companion_admin.owner_wallet($1) as w", [A.owner])).rows[0]!.w;
  assert.deepEqual([seen.enabled, seen.wallet, seen.entries.length <= 30, seen.entries.slice(0, 2).map((e: { kind: string; free: number; paid: number; note: string }) => [e.kind, e.free, e.paid, e.note])],
    [true, { freeCredits: 0, paidCredits: 0, owedCredits: 0, state: "ACTIVE" }, true, [["ADJUST", -150, 0, "take back"], ["ADJUST", 50, 0, "beta tester"]]]);
  // Looking opens no wallet and gives no welcome gift.
  const newcomer = (await pool.query("with u as (insert into auth.users(id, email) values (gen_random_uuid(), 'newcomer@wallet-fixture.test') returning id) insert into public.owners(auth_user_id, display_name) select id, 'Newcomer' from u returning id")).rows[0]!.id;
  assert.deepEqual((await pool.query("select companion_admin.owner_wallet($1) as w", [newcomer])).rows[0]!.w, { enabled: true, wallet: null, entries: [] });
  assert.equal((await pool.query("select count(*)::int as n from companion_private.wallets where owner_id = $1", [newcomer])).rows[0]!.n, 0);
  await pool.query("delete from auth.users where email = 'newcomer@wallet-fixture.test'");
  assert.deepEqual(await logged("WALLET_ADJUST"), { credits: -150, before: 150 });
  await assert.rejects(pool.query("select companion_admin.wallet_adjust($1, 0, 'nothing', gen_random_uuid())", [A.owner]), { code: "22023" });
  await assert.rejects(pool.query("select companion_admin.wallet_adjust($1, 5, '', gen_random_uuid())", [A.owner]), { code: "22023" });
  await assert.rejects(pool.query("select companion_admin.wallet_adjust($1, 5, 'nobody', gen_random_uuid())", [randomUUID()]), { code: "P0001" });
  // The console's form carries a one-time id: sent twice (a double click), it adds once.
  const form = randomUUID();
  const adjust = () => pool.query("select companion_admin.wallet_adjust($1, 30, 'once', $2) as r", [A.owner, form]);
  const twice = await Promise.allSettled([adjust(), adjust()]);
  assert.deepEqual(twice.map(r => r.status).sort(), ["fulfilled", "rejected"]);
  assert.equal((twice.find(r => r.status === "rejected") as PromiseRejectedResult).reason.code, "55000");
  assert.equal((await pool.query("select free_credits::int n from companion_private.wallets where owner_id = $1", [A.owner])).rows[0]!.n, 30);
  assert.equal((await pool.query("select count(*)::int n from companion_private.admin_log where action = 'WALLET_ADJUST' and reason = 'once'")).rows[0]!.n, 1);
  // The Owner's list, page by page: everything once, newest first, also rows of one moment; nothing of another Owner. Tried and taken back.
  const tried = await pool.connect();
  try {
    await tried.query("begin");
    await tried.query(`insert into companion_private.wallet_entries(owner_id, kind, request_id, delta_free, delta_paid, created_at)
      select $1, 'GRANT', 'page-' || g, g, 0, now() - interval '1 day' - make_interval(mins => (g + 3) / 4) from generate_series(1, 70) g`, [A.owner]);
    await tried.query("insert into companion_private.wallet_entries(owner_id, kind, request_id, delta_free, delta_paid) values ('00000000-0000-0000-0000-0000000001b1', 'GRANT', 'not-yours', 777, 0)");
    await tried.query("set local role companion_api");
    await tried.query("select set_config('request.jwt.claim.sub', $1, true)", [A.subject]);
    const pages: WalletEntryPage[] = [];
    do pages.push((await tried.query("select public.wallet_entries_list($1) as r", [pages.at(-1)?.nextCursor ?? null])).rows[0]!.r as WalletEntryPage);
    while (pages.at(-1)!.nextCursor !== null);
    const all = pages.flatMap(page => page.items);
    assert.ok(pages.length >= 3 && pages.slice(0, -1).every(page => page.items.length >= 30 && page.items.length < 34));
    assert.deepEqual(all.map(e => Date.parse(e.at)), all.map(e => Date.parse(e.at)).sort((a, b) => b - a));
    assert.equal(all.filter(e => Date.parse(e.at) < Date.now() - 86_000_000).reduce((sum, e) => sum + e.credits, 0), 70 * 71 / 2);
    assert.equal(all.some(e => e.credits === 777), false);
  } finally {
    await tried.query("rollback");
    tried.release();
  }
  await assert.rejects(pool.query("update companion_private.wallet_entries set delta_free = 0 where owner_id = $1", [A.owner]));
  passed("operators set the cap, the policy and an Owner's credits, each logged; the wallet history cannot be edited");
} finally {
  await pool.query(`update companion_private.wallet_policy set enabled = $1, welcome_credits = $2, credits_per_cent = $3, background_floor = $4`,
    [policyBefore.enabled, policyBefore.welcome_credits, policyBefore.credits_per_cent, policyBefore.background_floor]).catch(() => undefined);
  await pool.query("update companion_private.chat_quota set daily_calls = $1, owner_daily_calls = $2", [quotaBefore.daily_calls, quotaBefore.owner_daily_calls]).catch(() => undefined);
  await pool.query("update companion_private.platform_spend_cap set enabled = $1, daily_cost_minor = $2",
    [capBefore.enabled, capBefore.daily_cost_minor]).catch(() => undefined);
  await pool.query("update companion_private.chat_quota set owner_daily_cost_minor = 200").catch(() => undefined);
  await new Promise(resolve => server.close(resolve));
  await pool.end();
}
console.log(`Wallet integration passed (${groups} groups).`);
