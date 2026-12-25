/** The console's page 购买与会员 and an Owner's purchases, with a database that only writes down what it is asked. */
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { request as httpRequest } from "node:http";
import { after, it } from "node:test";
import type { BillingOverview, OwnerBilling } from "../src/admin/pages/billing.ts";
import type { AdminDb, AdminFunction, Setting } from "../src/admin/db.ts";
import { createAdminServer } from "../src/admin/server.ts";

const OWNER = "00000000-0000-4000-8000-000000000001", OTHER = "00000000-0000-4000-8000-000000000002", AT = "2026-12-20T08:00:00Z", NASTY = `<script>x("&'")</script>`;
const empty: BillingOverview = { policy: { sales: false, creditDailyCostMinor: 500, backgroundPaid: false, lateHours: 24, testOwners: [], refundsToShow: 2, updatedAt: AT },
  wallet: false, plans: [], products: [], waiting: [], refunders: [] };
const full: BillingOverview = { policy: { sales: true, creditDailyCostMinor: 1250, backgroundPaid: true, lateHours: 1, testOwners: [OWNER], refundsToShow: 3, updatedAt: AT }, wallet: true,
  plans: [{ code: "plus", title: NASTY, rank: 1, dailyCalls: 500, dailyCostMinor: 300, ownerDailyCalls: null, ownerDailyCostMinor: null, dailyVoice: 0, dailyImages: null, members: 4 }],
  products: [{ code: "credits.small", kind: "CREDITS", credits: 1000, plan: null, onSale: true, sold: 7 }, { code: "plus.month", kind: "MEMBERSHIP", credits: null, plan: "plus", onSale: false, sold: 0 },
    { code: "old.month", kind: "MEMBERSHIP", credits: null, plan: "gone", onSale: false, sold: 0 }],
  waiting: [{ store: "APPLE", transactionId: "71", product: "credits.big", why: "NOT_READY", at: AT }, { store: "APPLE", transactionId: "72", product: null, why: "NO_OWNER", at: AT }],
  refunders: [{ ownerId: OTHER, displayName: NASTY, refunds: 3 }] };
const owner: OwnerBilling = { ownerId: OWNER, plan: "plus", wallet: { state: "ACTIVE", freeCredits: 1000, paidCredits: 0, owedCredits: 900, updatedAt: AT },
  memberships: [{ store: "APPLE", test: false, chainId: "9", product: "plus.month", state: "GRACE", expiresAt: AT, graceUntil: AT, autoRenew: false, updatedAt: AT },
    { store: "APPLE", test: true, chainId: "8", product: "plus.month", state: "ACTIVE", expiresAt: AT, graceUntil: null, autoRenew: null, updatedAt: AT }],
  purchases: [{ store: "APPLE", test: false, transactionId: "71", product: "credits.small", quantity: 2, credits: 2000, purchasedAt: AT, expiresAt: null, refundedPercent: 40, grantedAt: AT },
    { store: "APPLE", test: true, transactionId: "73", product: "plus.month", quantity: 1, credits: 0, purchasedAt: AT, expiresAt: AT, refundedPercent: 0, grantedAt: null },
    { store: "APPLE", test: false, transactionId: "74", product: "plus.month", quantity: 1, credits: 0, purchasedAt: AT, expiresAt: AT, refundedPercent: 0, grantedAt: AT }] };

const servers: ReturnType<typeof createAdminServer>[] = [];
after(() => { for (const server of servers) server.close(); });
async function start(returns: { billing?: BillingOverview; owner_billing?: OwnerBilling | null; supervisor?: boolean } = {}) {
  const calls: unknown[][] = [], changes: [Setting, AdminFunction, ...unknown[]][] = [];
  const db: AdminDb = {
    async call<T>(fn: AdminFunction, ...args: unknown[]): Promise<T> {
      const quiet: Partial<Record<AdminFunction, unknown>> = { whoami: { login: "x", supervisor: returns.supervisor ?? true, data: "NONE" }, pending: { reports: 0, feedback: 0 }, pictures_pending: 0, settings_seen: "41",
        limits: { today: { cap: { enabled: false, dailyCostMinor: 1, spentMinor: 0, reachedAt: null, changedAt: AT, currency: "USD" }, owners: [], ownerCount: 0, providers: [], keys: [] } } };
      if (fn in quiet) return quiet[fn] as T;
      calls.push([fn, ...args]);
      return (fn === "billing" ? returns.billing ?? empty : fn === "owner_billing" ? returns.owner_billing === undefined ? owner : returns.owner_billing : undefined) as T;
    },
    async change(setting, seen, fn, ...args) { assert.equal(seen, "41"); changes.push([setting, fn, ...args]); },
  };
  const server = createAdminServer({ tailnet: { hostname: "admin", operators: new Map([["a@x.test", db]]) }, catalog: [], timeZone: "UTC", onError: e => { throw e; } });
  servers.push(server);
  const port = await new Promise<number>(resolve => server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)));
  const send = (path: string, form?: Record<string, string>) => new Promise<{ status: number; location: string | undefined; body: string }>((resolve, reject) => {
    const sent = httpRequest({ host: "127.0.0.1", port, path, method: form ? "POST" : "GET", headers: { Host: "admin", "Tailscale-User-Login": "a@x.test",
      ...(form ? { "Content-Type": "application/x-www-form-urlencoded", Origin: "http://admin" } : {}) } }, response => {
      let body = "";
      response.setEncoding("utf8").on("data", chunk => { body += chunk; }).on("end", () => resolve({ status: response.statusCode!, location: response.headers.location, body }));
    });
    sent.on("error", reject);
    sent.end(form && new URLSearchParams({ reason: "because", confirm: "yes", logSeen: "41", back: "/billing", ...form }).toString());
  });
  return { send, calls, changes };
}

it("starts with nothing sold, and says what is missing before it can be", async () => {
  const { send } = await start(), page = await send("/billing");
  assert.equal(page.status, 200);
  assert.match(page.body, /<span class="tag bad">关<\/span> 卖积分和会员/);
  assert.match(page.body, /APPLE_BUNDLE_ID 和 APPLE_APP_ID/);
  assert.match(page.body, /现在关着，积分包也就不卖/);
  assert.match(page.body, /每天最多花 \$5\.00 的模型费；写日记、自动发帖这些没人在等的事不花买来的积分/);
  assert.ok(!page.body.includes("付了钱，还没有给出去") && !page.body.includes("最近退款多的主人"));
  const forms = page.body.match(/<form [^>]*method="post"[^]*?<\/form>/g) ?? [];
  assert.ok(forms.length === 4 && forms.every(form => form.includes('name="logSeen" value="41"') && form.includes('name="reason"')), "each change with its reason, and what its page had seen");
  assert.match(page.body, /<a href="\/billing" class="on" aria-current="page">/);
});

it("shows what is sold, who it did not reach and who gives much back, with everything escaped", async () => {
  const { send } = await start({ billing: full }), page = (await send("/billing")).body;
  assert.ok(!page.includes("<script>x") && page.includes("&lt;script&gt;x"));
  assert.match(page, /credits\.big<\/td>\s*<td>后台没有这个商品编号/);
  assert.match(page, /72<\/td><td><\/td>\s*<td>在 App 外面买的/);
  assert.match(page, new RegExp(`<a class="muted" href="/billing/owners/${OTHER}">看购买</a></td><td class="num">3 次`));
  assert.match(page, /500 次、\$3\.00<\/td><td><span class="muted">同免费<\/span> 次、<span class="muted">同免费<\/span><\/td>\s*<td>0<\/td><td><span class="muted">同免费/);
  assert.match(page, /1,000 积分<\/td>\s*<td><span class="tag good">在卖<\/span><\/td><td class="num">7/);
  assert.match(page, /会员：gone/);
  assert.match(page, new RegExp(`<textarea name="owners" rows="3">${OWNER}</textarea>`));
});

it("shows one Owner's wallet and purchases, and freezes the wallet with a tick", async () => {
  const { send, calls } = await start(), page = (await send(`/billing/owners/${OWNER}`)).body;
  assert.match(page, /欠的积分<b>900<\/b>/);
  assert.match(page, /扣款失败，宽限中[^]*宽限到[^]*不会<\/td>[^]*测试[^]*还不知道/);
  assert.match(page, /credits\.small × 2<\/td>\s*<td>2,000 积分<\/td>\s*<td><span class="tag bad">退了 40%<\/span>/);
  assert.match(page, /没有给<\/span>/);
  assert.match(page, /会员到 2026/);
  calls.length = 0;
  assert.equal((await send(`/billing/owners/${OWNER}/freeze`, { confirm: "" })).status, 409, "not without the tick");
  assert.equal((await send(`/billing/owners/${OWNER}/freeze`, { back: `/billing/owners/${OWNER}` })).location, `/billing/owners/${OWNER}?ok=1`);
  await send(`/billing/owners/${OWNER}/unfreeze`, {});
  assert.deepEqual(calls, [["wallet_freeze", OWNER, true, "because"], ["wallet_freeze", OWNER, false, "because"]]);
  assert.equal((await send(`/billing/owners/${OWNER}/freeze`)).status, 404);
  assert.equal((await send("/billing/owners/x")).status, 404);
  const frozen = await start({ owner_billing: { ownerId: OWNER, plan: null, wallet: { ...owner.wallet!, state: "FROZEN" }, memberships: [], purchases: [] } });
  assert.match((await frozen.send(`/billing/owners/${OWNER}`)).body, new RegExp(`action="/billing/owners/${OWNER}/unfreeze"`));
  assert.match((await (await start({ owner_billing: { ownerId: OWNER, plan: null, wallet: null, memberships: [], purchases: [] } })).send(`/billing/owners/${OWNER}`)).body, /欠的积分<b>0<\/b>/);
  assert.equal((await (await start({ owner_billing: null })).send(`/billing/owners/${OWNER}`)).status, 404, "a closed account, for whoever was not let in");
});

it("changes each thing under its own name in the log, and only what its form shows", async () => {
  const { send, calls, changes } = await start({ billing: full });
  for (const [path, form, setting, change] of [
    ["/billing/sales", { enabled: "off" }, { type: "BILLING_POLICY", id: "policy" }, ["billing_policy_set", false, 1250, true, 1, [OWNER], 3]],
    ["/billing/policy", { cost: "7.5", background: "off", late: "48", refunds: "0", owners: `${OTHER.toUpperCase()}\n ${OWNER}, ${OWNER}` }, { type: "BILLING_POLICY", id: "policy" }, ["billing_policy_set", true, 750, false, 48, [OTHER, OWNER], 1]],
    ["/billing/plan", { code: "plus", title: " 会员 ", rank: "2", calls: "", cost: "3", ownerCalls: "900", ownerCost: "", voice: "10", images: "" }, { type: "BILLING_PLAN", id: "plus" }, ["billing_plan_set", "plus", "会员", 2, null, 300, 900, null, 10, null]],
    ["/billing/product", { code: "credits.big", kind: "CREDITS", credits: "5000", plan: "plus", onSale: "on" }, { type: "BILLING_PRODUCT", id: "credits.big" }, ["billing_product_set", "credits.big", "CREDITS", 5000, null, true]],
    ["/billing/product", { code: "plus.year", kind: "MEMBERSHIP", credits: "9", plan: "plus" }, { type: "BILLING_PRODUCT", id: "plus.year" }, ["billing_product_set", "plus.year", "MEMBERSHIP", null, "plus", false]],
  ] as const) {
    changes.length = 0;
    const sent = await send(path, form);
    assert.equal(sent.status, 303, `${path}: ${/class="err">([^<]*)/.exec(sent.body)?.[1]}`);
    assert.deepEqual(changes, [[setting, ...change, "because"]], path);
  }
  changes.length = 0; calls.length = 0;
  for (const [path, form] of [["/billing/sales", { enabled: "maybe" }], ["/billing/policy", { cost: "", late: "1", refunds: "1" }], ["/billing/policy", { cost: "1", late: "169", refunds: "1" }],
    ["/billing/policy", { cost: "1", late: "1", refunds: "1", owners: "somebody" }], ["/billing/policy", { cost: "1.234", late: "1", refunds: "1" }],
    ["/billing/plan", { code: "Plus", title: "x", rank: "1" }], ["/billing/plan", { code: "plus", title: " ", rank: "1" }], ["/billing/plan", { code: "plus", title: "x", rank: "" }], ["/billing/plan", { code: "plus", title: "x", rank: "1", calls: "-1" }],
    ["/billing/product", { code: "a", kind: "CREDITS", credits: "0" }], ["/billing/product", { code: "a", kind: "CREDITS" }], ["/billing/product", { code: "a", kind: "MEMBERSHIP", plan: "" }], ["/billing/product", { code: "a" }]] as const) {
    assert.equal((await send(path, form)).status, 409, `${path} ${JSON.stringify(form)}`);
  }
  assert.deepEqual(changes, []);
  assert.equal((await send("/billing/nothing", {})).status, 404);
});

it("is a 主管's, pages and forms", async () => {
  const { send, calls, changes } = await start({ supervisor: false });
  for (const [path, form] of [["/billing"], [`/billing/owners/${OWNER}`], ["/billing/sales", { enabled: "on" }], [`/billing/owners/${OWNER}/freeze`, {}]] as const) assert.equal((await send(path, form)).status, 403, path);
  assert.deepEqual([calls, changes], [[], []]);
});
