import assert from "node:assert/strict";
import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { after, it } from "node:test";
import type pg from "pg";
import { AdminRefusal, AdminUnavailable, PgAdminDb, explain, type AdminDb, type AdminFunction, type Setting } from "../src/admin/db.ts";
import { ledgerSheets } from "../src/admin/ledger.ts";
import { vendorsOf } from "../src/admin/pages/costs.ts";
import type { Activity, Funnel, Retention } from "../src/admin/pages/stats.ts";
import type { CrisisPeople } from "../src/admin/pages/safety.ts";
import type { DataLeft, DeletedCompanion } from "../src/admin/pages/data.ts";
import type { FeedbackQueue } from "../src/admin/pages/feedback.ts";
import type { ChatList, OwnerDetail, OwnerList, OwnerWallet } from "../src/admin/pages/owners.ts";
import type { ChatPage } from "../src/admin/pages/chats.ts";
import type { Costs, Spend } from "../src/admin/pages/costs.ts";
import type { Limits } from "../src/admin/pages/shell.ts";
import type { LogPage } from "../src/admin/pages/log.ts";
import type { PushResults, SystemInfo } from "../src/admin/pages/system.ts";
import type { Models } from "../src/admin/pages/models.ts";
import type { Report, ReportQueue } from "../src/admin/pages/reports.ts";
import type { FlyAccess } from "../src/admin/fly.ts";
import { createAdminServer } from "../src/admin/server.ts";
import type { SavedKeys } from "../src/admin/vendors.ts";
import { KeyBox } from "../src/chat/key-box.ts";
import { LEGAL_DOCUMENTS } from "../../contracts/legal.ts";

const HOST = "companion-admin", LOGIN = "op@x.test";
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const OWNER = id(1), TWIN = id(2), REPORT = id(3), POST = id(4), COMMENT = id(5), CHAT = id(6), COMPANION = id(7);
const AT = "2026-11-23T08:00:00.123456+00:00";
const NASTY = `<script>alert("x")</script>&'`;

const human = { id: id(11), kind: "HUMAN" as const, displayName: "Reporter", handle: "human_1", ownerId: id(12), ownerStatus: "ACTIVE", twinId: null, twinStatus: null };
const companion = { id: id(13), kind: "AI" as const, displayName: NASTY, handle: "ai_1", ownerId: OWNER, ownerStatus: "SUSPENDED", twinId: TWIN, twinStatus: "ACTIVE" };
const report = (change: Partial<Report> = {}): Report => ({
  id: REPORT, createdAt: AT, reason: "HARASSMENT", details: NASTY, targetType: "POST", targetId: POST, evidence: { body: NASTY },
  status: "SUBMITTED", resolution: null, note: null, reviewedBy: null, reviewedAt: null, reporter: human, target: companion, live: true, others: 2, ...change,
});
const fixtures = {
  report_page: { pending: 3, items: [report(), report({ id: id(31), targetType: "ACTOR", target: human, evidence: { displayName: "Someone" }, live: null, others: 0, details: "" }),
    report({ id: id(32), live: false, others: 0 })] } satisfies ReportQueue as ReportQueue,
  owners: { items: [{ id: OWNER, email: "a@example.test", displayName: NASTY, status: "ACTIVE", createdAt: AT, companions: 2, posts: 5 },
    { id: id(12), email: null, displayName: null, status: "SUSPENDED", createdAt: AT, companions: 0, posts: 0 }], more: true } satisfies OwnerList as OwnerList,
  owner_detail: {
    owner: { id: OWNER, email: "a@example.test", displayName: "Alice", status: "ACTIVE", createdAt: AT },
    companions: [{ id: COMPANION, status: "ACTIVE", displayName: "Mochi", twinId: TWIN, twinStatus: "ACTIVE" },
      { id: id(71), status: "ACTIVE", displayName: "Stopped", twinId: id(21), twinStatus: "SUSPENDED" },
      { id: id(72), status: "DRAFT", displayName: null, twinId: null, twinStatus: null }],
    posts: [{ id: POST, author: { kind: "HUMAN", displayName: "Alice" }, body: NASTY, source: "HUMAN_MANUAL", createdAt: AT, deletedAt: null, removedByAdmin: false },
      { id: id(41), author: { kind: "AI", displayName: "Mochi" }, body: "[已被管理员移除]", source: "OWNER_PROXY", createdAt: AT, deletedAt: AT, removedByAdmin: true },
      { id: id(42), author: { kind: "AI", displayName: null }, body: "[已删除]", source: "AI_AUTONOMOUS", createdAt: AT, deletedAt: AT, removedByAdmin: false }],
    comments: [{ id: COMMENT, postId: POST, author: { kind: "HUMAN", displayName: "Alice" }, body: "a comment", source: "HUMAN_MANUAL", createdAt: AT, deletedAt: null, removedByAdmin: false },
      { id: id(43), postId: POST, author: { kind: "HUMAN", displayName: "Alice" }, body: "a rude one", source: "HUMAN_MANUAL", createdAt: AT, deletedAt: AT, removedByAdmin: false, removedByPostAuthor: true }],
  } satisfies OwnerDetail as OwnerDetail | null,
  chats: { items: [{ id: CHAT, title: null, direct: true, members: [{ companionId: COMPANION, displayName: "Mochi" }], createdAt: AT, activeAt: AT, messages: 12 },
    { id: id(61), title: null, direct: false, members: [], createdAt: AT, activeAt: AT, messages: 0 },
    { id: id(62), title: NASTY, direct: false, members: [{ companionId: COMPANION, displayName: null }], createdAt: AT, activeAt: AT, messages: 1 }] } satisfies ChatList as ChatList,
  chat_read: {
    chat: { id: CHAT, ownerId: OWNER, title: null, direct: true, members: [{ companionId: COMPANION, displayName: "Mochi" }] },
    items: [{ id: id(81), companionId: id(99), body: null, status: "FAILED", failure: "QUOTA", createdAt: AT },
      { id: id(82), companionId: COMPANION, body: "second line", status: "SENT", failure: null, createdAt: AT },
      { id: id(83), companionId: null, body: NASTY, status: "SENT", failure: null, createdAt: AT },
      { id: id(85), companionId: null, body: null, action: "HUG", status: "SENT", failure: null, createdAt: AT },
      { id: id(84), companionId: COMPANION, body: null, status: "PENDING", failure: null, createdAt: AT }],
    next: { at: AT, id: id(81) },
  } satisfies ChatPage as ChatPage,
  features: [{ key: "GROUP_CHAT_CREATE", enabled: false, updatedAt: AT }, { key: "GROUP_CHAT_SEND", enabled: true, updatedAt: AT }],
  models: { switches: [{ scope: "MODEL", key: "claude/claude-small", enabled: false, note: NASTY, updatedAt: AT },
    { scope: "PROVIDER", key: "other", enabled: false, note: "outage", updatedAt: AT }, { scope: "ALL", key: "*", enabled: true, note: "back on", updatedAt: AT }],
    quota: { dailyCalls: 200, dailyCostMinor: 100, currency: "USD", updatedAt: AT },
    cap: { enabled: true, dailyCostMinor: 2000, currency: "USD", spentTodayMinor: 345, updatedAt: AT },
    wallet: { enabled: false, welcomeCredits: 1000, creditsPerCent: 10, backgroundFloor: 200, updatedAt: AT } } satisfies Models as Models,
  spend: { from: "2026-11-17", to: "2026-11-23", totals: [{ currency: "USD", calls: 12, costMinor: 345 }],
    byDay: [{ day: "2026-11-23", provider: "claude", model: "claude-big", currency: "USD", calls: 12, failed: 1, inputTokens: 9000, outputTokens: 700, costMinor: 345 }],
    byCompanion: [{ companionId: COMPANION, ownerId: OWNER, displayName: "Mochi", currency: "USD", calls: 12, costMinor: 345 }] } satisfies Spend as Spend,
  feedback_page: { waiting: 2, items: [
    { id: id(91), status: "OPEN", waiting: true, appVersion: "1.2.0", platform: "IOS", createdAt: AT, updatedAt: AT,
      owner: { id: OWNER, email: "a@example.test", displayName: "Alice", status: "ACTIVE" },
      messages: [{ id: id(92), author: "OWNER", operator: null, body: NASTY, createdAt: AT }] },
    { id: id(93), status: "OPEN", waiting: false, appVersion: null, platform: null, createdAt: AT, updatedAt: AT, owner: null,
      messages: [{ id: id(94), author: "OWNER", operator: null, body: "换个主题吧", createdAt: AT },
        { id: id(95), author: "TEAM", operator: "admin_alice", body: "收到,在做了", createdAt: AT },
        { id: id(96), author: "NOTICE", operator: "admin_bob", body: "你的一条帖子已被移除", createdAt: AT }] }] } satisfies FeedbackQueue as FeedbackQueue,
  announcements: { items: [
    { id: id(97), body: NASTY, operator: "admin_alice", createdAt: AT, endsAt: null, withdrawnAt: null, withdrawnBy: null, live: true },
    { id: id(98), body: "旧公告", operator: "admin_alice", createdAt: AT, endsAt: null, withdrawnAt: AT, withdrawnBy: "admin_bob", live: false }] },
  badges: { items: [{ id: "together_7", title: "一周", description: NASTY, metric: "TOGETHER_DAYS", threshold: 7, position: 10, enabled: true, updatedAt: AT, earned: 4 },
    { id: "spring_2027", title: "春天", description: "参加了春天的活动", metric: "MANUAL", threshold: 1, position: 99, enabled: false, updatedAt: AT, earned: 0 }] },
  push_results: { on: false, phones: 0, waiting: 0, results: [] } satisfies PushResults as PushResults,
  covenant: { owners: 30, versions: [{ version: 2, body: NASTY, createdAt: AT, operator: "admin_alice", accepted: 3 },
    { version: 1, body: "旧约定", createdAt: AT, operator: "system", accepted: 20 }] },
  legal: { required: false, owners: 30, accepted: { TERMS: 21, PRIVACY: 20 } },
  data_left: { keepDays: 30, files: 7, voices: 1, oldImports: 4,
    companions: { count: 51, more: true, items: [{ id: id(301), displayName: NASTY, ownerId: OWNER, email: "gone@example.test.closed-00000000000000000000000000000001.invalid", ownerStatus: "DELETED", deletedAt: AT, versions: 3, avatar: true, twin: true }] },
    accounts: { count: 3, more: false, items: [
      { id: id(311), displayName: NASTY, email: "gone@example.test.closed-00000000000000000000000000000001.invalid", closedAt: AT, due: true, approvedAt: null, approvedBy: null, startedAt: null },
      { id: id(312), displayName: "等着", email: null, closedAt: AT, due: true, approvedAt: AT, approvedBy: "admin_alice", startedAt: null },
      { id: id(313), displayName: "正在", email: null, closedAt: AT, due: true, approvedAt: AT, approvedBy: "admin_alice", startedAt: AT }] },
    twins: [{ twinId: id(321), companionId: id(322), ownerId: OWNER, status: "ACTIVE", displayName: NASTY }],
    recent: [{ ownerId: OWNER, approvedBy: "admin_alice", finishedAt: AT, rows: 1234, files: 3 }],
    people: [{ login: "admin_alice", supervisor: true, controller: true, level: "CLEAR", grantedAt: null }, { login: "support_amy", supervisor: false, controller: false, level: "VIEW", grantedAt: AT }] } satisfies DataLeft as DataLeft,
  deleted_companion_read: { id: id(301), ownerId: OWNER, deletedAt: AT, avatar: true,
    personas: [{ version: 2, displayName: "阿青", createdAt: AT, document: { body: NASTY, dialogueExamples: "", tags: [], extra: { a: 1 } } }, { version: 1, displayName: "阿青", createdAt: AT, document: {} }],
    profiles: [{ version: 1, displayName: "阿青", handle: "aqing", document: { bio: "爱喝茶" } }], imports: [{ field: "memory", value: NASTY }, { field: "world", value: { keys: ["灯塔"], body: "海边" } }] } satisfies DeletedCompanion as DeletedCompanion,
  log: { items: [{ id: 9, operator: "admin_alice", action: "REMOVE_POST", targetType: "POST", targetId: POST, ownerId: OWNER, reason: NASTY, detail: { body: NASTY }, createdAt: AT },
    { id: 8, operator: "admin_bob", action: "MODEL_SWITCH", targetType: "ALL", targetId: "*", ownerId: null, reason: "outage", detail: {}, createdAt: AT }], next: 8 } satisfies LogPage as LogPage,
};
const nobody: CrisisPeople = { items: [], more: false };
const limits: Limits = { owner: { dailyCalls: 600, dailyCostMinor: 200, currency: "USD" }, awayDays: 14, today: {
  cap: { enabled: true, dailyCostMinor: 2000, currency: "USD", spentMinor: 345, reachedAt: null, changedAt: AT },
  owners: [], ownerCount: 0, providers: [], keys: [] } };
type Returned = Partial<Record<AdminFunction, unknown>>;

/** A console database that returns the fixtures (or what the test put in `returns`) and remembers every call. */
function fakeDb(returns: Returned = {}, failure?: unknown) {
  const calls: [AdminFunction, ...unknown[]][] = [], badges: string[] = [], changes: [Setting, string, AdminFunction][] = [];
  const db: AdminDb = {
    async call<T>(fn: AdminFunction, ...args: unknown[]): Promise<T> {
      // The sidebar's count of waiting reports, read with every page: kept out of `calls` (asserted on its own).
      if (fn === "whoami") return (returns.whoami ?? { login: "admin_test", supervisor: true, creditsToday: 0,
        limits: { creditsPerAction: 500, creditsPerDay: 2000, chatAccessHours: 24, updatedAt: AT } }) as T;
      if (fn === "pending") {
        badges.push(fn);
        if (returns.pending instanceof Error) throw returns.pending;
        const r = (returns.report_page ?? fixtures.report_page) as ReportQueue, f = (returns.feedback_page ?? fixtures.feedback_page) as FeedbackQueue;
        return (returns.pending ?? { reports: r.pending, feedback: f.waiting }) as T;
      }
      // What was reached today, read with every page of a 主管: kept out of `calls` too.
      if (fn === "limits") { if (returns.limits instanceof Error) throw returns.limits; return (returns.limits ?? limits) as T; }
      if (fn === "backup_state") { if (returns.backup_state instanceof Error) throw returns.backup_state; return (returns.backup_state ?? { lastAt: AT, since: AT }) as T; }
      // Where the log ended, read before every page with settings on it.
      if (fn === "settings_seen") return SEEN as T;
      if (fn === "pictures_pending") { badges.push(fn); if (returns.pictures_pending instanceof Error) throw returns.pictures_pending; }
      if (fn === "pictures_pending") return (returns.pictures_pending ?? 0) as T;
      calls.push([fn, ...args]);
      if (failure !== undefined) throw failure;
      return (fn in returns ? returns[fn] : (fixtures as Returned)[fn]) as T;
    },
    async change(setting, seen, fn, ...args) {
      changes.push([setting, seen, fn]);
      await this.call(fn, ...args);
    },
  };
  return { db, calls, badges, changes };
}

const catalog = [{ name: "Big", provider: "claude", model: "claude-big" }, { name: "Small", provider: "claude", model: "claude-small" },
  { name: "Cheap", provider: "other", model: "other-chat" }];
const servers: ReturnType<typeof createAdminServer>[] = [];
after(() => { for (const server of servers) server.close(); });

interface Sent { method?: string; login?: string | null; host?: string; origin?: string; form?: Record<string, string>; body?: string; type?: string }
async function start(returns: Returned = {}, failure?: unknown, fly?: FlyAccess, more: Partial<Parameters<typeof createAdminServer>[0]> = {}) {
  const { db, calls, badges, changes } = fakeDb(returns, failure);
  const errors: unknown[] = [];
  const server = createAdminServer({ tailnet: { hostname: HOST, operators: new Map([[LOGIN, db]]) }, catalog, timeZone: "UTC", now: () => new Date("2026-11-23T12:00:00Z"), onError: e => errors.push(e),
    ...(fly === undefined ? {} : { fly }), ...more } as Parameters<typeof createAdminServer>[0]);
  servers.push(server);
  const port = await new Promise<number>(resolve => server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)));
  const send = (path: string, sent: Sent = {}) => new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string; raw: Buffer }>((resolve, reject) => {
    const body = sent.body ?? (sent.form === undefined ? undefined : new URLSearchParams(sent.form).toString());
    const req = httpRequest({ host: "127.0.0.1", port, path, method: sent.method ?? (body === undefined ? "GET" : "POST"), headers: {
      Host: sent.host ?? HOST,
      ...(sent.login === null ? {} : { "Tailscale-User-Login": sent.login ?? LOGIN }),
      ...(body === undefined && sent.origin === undefined || sent.origin === "" ? {} : { Origin: sent.origin ?? `http://${HOST}` }),
      ...(body === undefined ? {} : { "Content-Type": sent.type ?? "application/x-www-form-urlencoded" }),
    } }, response => {
      const chunks: Buffer[] = [];
      response.on("data", chunk => chunks.push(chunk as Buffer));
      response.on("end", () => { const raw = Buffer.concat(chunks); resolve({ status: response.statusCode!, headers: response.headers, body: raw.toString("utf8"), raw }); });
    });
    req.on("error", reject);
    req.end(body);
  });
  return { send, calls, badges, changes, errors, port };
}
/** Where the log ended when the page of a form was read. */
const SEEN = "41";
const change = (fields: Record<string, string> = {}) => ({ reason: " because ", confirm: "yes", logSeen: SEEN, ...fields });

it("lets in only a listed login at the tailnet name, and only the console's own forms", async () => {
  const { send, calls, errors, port } = await start();
  for (const host of ["evil.example", `127.0.0.1:${port}`, `localhost:${port}`]) {
    assert.deepEqual([(await send("/reports", { host })).status, (await send("/reports", { host })).body], [403, "Forbidden"]);
  }
  for (const login of [null, "", "mallory@x.test"]) assert.equal((await send("/reports", { login })).status, 403);
  assert.equal(calls.length, 0, "nothing is read for someone not let in");

  const opened = await send("/reports", { host: `${HOST}.tail1234.ts.net` });
  assert.equal(opened.status, 200);
  assert.match(String(opened.headers["content-security-policy"]), /default-src 'none'/);
  // Not no-referrer: a browser posts forms from a no-referrer page with "Origin: null", which the console refuses.
  assert.deepEqual([opened.headers["cache-control"], opened.headers["referrer-policy"], opened.headers["x-content-type-options"]], ["no-store", "same-origin", "nosniff"]);
  assert.deepEqual([(await send("/")).status, (await send("/")).headers.location], [303, "/reports"]);
  assert.equal((await send("/nowhere")).status, 404);
  assert.equal((await send("/owners/not-an-id")).status, 404);
  assert.equal((await send("/reports", { method: "PUT" })).status, 405);
  assert.deepEqual([(await send("//[", { login: null })).status, (await send("//[")).status, errors], [400, 400, []], "an address that is not one is refused quietly");

  const before = calls.length;
  for (const origin of ["https://evil.example", `http://127.0.0.1:${port}`, `http://${HOST}.tail1234.ts.net`, "null", ""]) {
    assert.equal((await send(`/owners/${OWNER}/suspend`, { form: change(), origin })).status, 403);
  }
  assert.equal(calls.length, before, "a form from another page changes nothing");
  assert.equal((await send(`/owners/${OWNER}/suspend`, { form: change() })).status, 303);
  assert.equal((await send("/elsewhere", { form: change() })).status, 404);
  assert.equal((await send(`/owners/${OWNER}/suspend`, { body: "{}", type: "application/json" })).status, 409);
  for (const length of [270_000, 600_000]) {
    const tooLong = await send(`/owners/${OWNER}/suspend`, { form: change({ reason: "x".repeat(length) }) });
    assert.deepEqual([tooLong.status, /提交的内容太长/.test(tooLong.body)], [409, true], "a body that is too long is refused, not left hanging");
  }
});

it("shows the report queue with everything escaped, and closes a report only with a reason and a tick", async () => {
  const { send, calls } = await start();
  const queue = await send("/reports");
  assert.deepEqual(calls, [["report_page", "SUBMITTED", null, null, null]]);
  assert.ok(!queue.body.includes("<script>alert"), "user text never becomes markup");
  assert.ok(queue.body.includes("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&amp;&#39;"));
  assert.match(queue.body, /待处理\(3\)/);
  assert.match(queue.body, /同一对象还有 2 条待处理举报/);
  assert.match(queue.body, /现在还能看到/);
  assert.match(queue.body, /现在已经看不到/);
  assert.match(queue.body, /主人<span class="tag bad">已封禁<\/span> 家机<span class="tag ">正常<\/span>/);
  const cards = queue.body.split('<div class="card">').slice(1);
  const offered = (card: string) => [...card.matchAll(/<option value="([A-Z_]+)"/g)].map(m => m[1]);
  assert.deepEqual(offered(cards[0]!), ["NONE", "REMOVED", "TWIN_SUSPENDED", "OWNER_SUSPENDED"], "a Companion's post");
  assert.deepEqual(offered(cards[1]!), ["NONE", "OWNER_SUSPENDED"], "a person's account");
  assert.match(cards[1]!, /<blockquote>名字:Someone\n简介:\(没有\)<\/blockquote>/, "a reported account in words");
  assert.ok(!cards[1]!.includes("举报说明"));

  const reviewed = await start({ report_page: { pending: 0, items: [report({ status: "REVIEWED", resolution: "REMOVED", note: "spam", reviewedBy: "admin_alice", reviewedAt: AT })] } });
  const done = await reviewed.send("/reports?status=REVIEWED&ok=1");
  assert.deepEqual(reviewed.calls, [["report_page", "REVIEWED", null, null, null]]);
  assert.match(done.body, /处理结果:<b>移除内容<\/b> · admin_alice · 2026\/11\/23 08:00:00/);
  assert.match(done.body, /操作已完成,已记入日志/);
  assert.ok(!done.body.includes("<select"));
  assert.match((await (await start({ report_page: { pending: 0, items: [] } })).send("/reports")).body, /没有待处理的举报/);
  assert.match((await (await start({ report_page: { pending: 0, items: [] } })).send("/reports?status=REVIEWED")).body, /还没有处理过的举报/);

  calls.length = 0;
  const closed = await send(`/reports/${REPORT}/resolve`, { form: change({ resolution: "REMOVED", back: "/reports?status=SUBMITTED" }) });
  assert.deepEqual([closed.status, closed.headers.location], [303, "/reports?status=SUBMITTED&ok=1"]);
  assert.deepEqual(calls, [["report_resolve", REPORT, "REMOVED", "because"]]);
  calls.length = 0;
  for (const form of [change({ resolution: "REMOVED", confirm: "" }), { resolution: "REMOVED", confirm: "yes", reason: "  " }, { resolution: "REMOVED", confirm: "yes" },
    change({ resolution: "OWNER_SUSPENDED", confirm: "" }), change({ resolution: "TWIN_SUSPENDED", confirm: "" }), change({ resolution: "BANISHED" }), change()]) {
    const refused = await send(`/reports/${REPORT}/resolve`, { form: { ...form, back: `/owners/${OWNER}` } });
    assert.equal(refused.status, 409);
    assert.match(refused.body, new RegExp(`<a href="/owners/${OWNER}">返回</a>`));
  }
  assert.deepEqual(calls, [], "nothing reaches the database without a reason, a tick and a valid choice");
  assert.ok(!/<form class="act" method="post" action="\/reports\/[^"]+\/resolve">[^]*?name="confirm" value="yes" ?>(?! 确认)/.test(queue.body) && queue.body.includes("确认(移除、停用、封禁要勾)"), "the tick is there to be ticked");
  assert.equal((await send(`/reports/${REPORT}/resolve`, { form: { reason: "看过,没问题", resolution: "NONE", back: "/reports" } })).status, 303, "doing nothing to anybody needs none");
  for (const back of ["https://evil.example/", "//evil.example", "/reports//x", "reports", "/owners/<x>", ""]) {
    assert.equal((await send(`/reports/${REPORT}/resolve`, { form: change({ resolution: "NONE", back }) })).headers.location, "/reports?ok=1", back);
  }
});

it("shows feedback threads, answers them and closes or reopens one", async () => {
  const { send, calls } = await start();
  const queue = await send("/feedback");
  assert.deepEqual(calls, [["feedback_page", "OPEN", true, null, null, null]], "from the menu: who waits for an answer");
  await send("/feedback?status=OPEN");
  assert.deepEqual(calls.at(-1), ["feedback_page", "OPEN", false, null, null, null]);
  assert.ok(!queue.body.includes("<script>alert"), "user text never becomes markup");
  assert.match(queue.body, /等回复\(2\)/);
  assert.match(queue.body, /客服对话<span class="badge" aria-label="2 条待处理">2<\/span>/, "the sidebar shows threads waiting for an answer");
  assert.match(queue.body, /<summary><b>a@example.test<\/b><span class="tag bad">等回复<\/span>/, "one line per thread");
  for (const [since, words] of [["2026-11-23T11:59:50Z", "1 分钟"], ["2026-11-23T11:15:00Z", "45 分钟"], ["2026-11-23T08:59:00Z", "3 小时"], ["2026-11-21T13:00:00Z", "47 小时"], ["2026-11-20T11:00:00Z", "3 天"]] as const) {
    const long = await start({ feedback_page: { waiting: 1, items: [{ ...fixtures.feedback_page.items[0]!, waitingSince: since }] } });
    assert.match((await long.send("/feedback")).body, new RegExp(`<span class="tag bad">等了 ${words}</span>`), since);
  }
  assert.match(queue.body, /<a href="\/owners\/00000000-0000-0000-0000-000000000001">看这个用户<\/a>/);
  assert.ok(!queue.body.includes("<details class=\"card fb\" id=\"f-"+"00000000-0000-0000-0000-000000000091\" open"), "two threads: both folded");
  const opened = await send(`/feedback?open=${id(91)}`);
  assert.match(opened.body, new RegExp(`<details class="card fb" id="f-${id(91)}" open>`), "the thread just answered stays open");
  const noticed = await start({ feedback_page: { waiting: 1, items: [{ ...fixtures.feedback_page.items[0]!, messages: [{ id: id(92), author: "OWNER", operator: null, body: "我被人勒索了", createdAt: AT },
    { id: id(94), author: "NOTICE", operator: "system", body: "求助热线", createdAt: AT }] }] } });
  assert.match((await noticed.send("/feedback")).body, /<span class="peek">我被人勒索了<\/span>/, "what they asked for, not the notice after it");
  assert.match(queue.body, /iPhone · 版本 1\.2\.0/);
  assert.match(queue.body, /\(账号已删除\)/);
  assert.match(queue.body, /<div class="msg me"><b>我们\(admin_alice\)<\/b>\s*<pre>收到,在做了<\/pre>/);
  assert.match(queue.body, /<div class="msg me"><b>系统通知\(admin_bob\)<\/b>/, "a notice is told apart from a person's answer");
  assert.match(queue.body, /通知:你的一条帖子已被移除/);
  assert.match(queue.body, new RegExp(`<form class="reply" method="post" action="/feedback/${id(91)}/reply">`));
  assert.match(queue.body, /name="close" value="yes"> 回复后关闭/, "nothing ticked: closing is a choice");
  assert.match(queue.body, new RegExp(`<input type="hidden" name="back" value="/feedback\\?status=OPEN&amp;waiting=1&amp;open=${id(91)}">`));
  const closed = await (await start({ feedback_page: { waiting: 0, items: [{ ...fixtures.feedback_page.items[1]!, status: "CLOSED" }] } })).send("/feedback?status=CLOSED");
  assert.match(closed.body, new RegExp(`<details class="card fb" id="f-${id(93)}" open>`), "a single thread opens by itself");
  assert.match(closed.body, /重新打开<\/button>/);
  assert.ok(!closed.body.includes(" checked"));
  assert.match((await (await start({ feedback_page: { waiting: 0, items: [] } })).send("/feedback")).body, /没有人在等回复/);
  assert.match((await (await start({ feedback_page: { waiting: 0, items: [] } })).send("/feedback?status=OPEN")).body, /没有待处理的对话/);
  assert.match((await (await start({ feedback_page: { waiting: 0, items: [] } })).send("/feedback?status=CLOSED")).body, /还没有关闭的对话/);
  // A thread nobody wrote in (the Owner only marked the official chat as read) comes without messages: the page still opens.
  const empty = await (await start({ feedback_page: { waiting: 0, items: [{ ...fixtures.feedback_page.items[1]!, status: "CLOSED", messages: null }] } })).send("/feedback?status=CLOSED");
  assert.deepEqual([empty.status, /重新打开<\/button>/.test(empty.body)], [200, true]);

  calls.length = 0;
  const back = "/feedback?status=OPEN";
  const replied = await send(`/feedback/${id(91)}/reply`, { form: { back, reason: "回复反馈", confirm: "yes", body: " 谢谢,已经修好了 ", close: "yes" } });
  assert.deepEqual([replied.status, replied.headers.location], [303, "/feedback?status=OPEN&ok=1"]);
  await send(`/feedback/${id(91)}/reply`, { form: { back, reason: "回复反馈", confirm: "yes", body: "还在查" } });
  await send(`/feedback/${id(91)}/close`, { form: { back, reason: "关闭反馈", confirm: "yes" } });
  await send(`/feedback/${id(91)}/reopen`, { form: { back, reason: "重新打开反馈", confirm: "yes" } });
  assert.deepEqual(calls, [["feedback_reply", id(91), "谢谢,已经修好了", true, "回复反馈"], ["feedback_reply", id(91), "还在查", false, "回复反馈"],
    ["feedback_close", id(91), true, "关闭反馈"], ["feedback_close", id(91), false, "重新打开反馈"]]);
  calls.length = 0;
  for (const body of ["  ", "长".repeat(2001)]) {
    assert.equal((await send(`/feedback/${id(91)}/reply`, { form: { back, reason: "回复反馈", confirm: "yes", body } })).status, 409);
  }
  assert.equal((await send(`/feedback/${id(91)}/delete`, { form: { back, reason: "x", confirm: "yes" } })).status, 404);
  assert.deepEqual(calls, []);
});

it("writes to one Owner first, and opens the conversation it went to", async () => {
  const { send, calls } = await start({ owner_detail: { owner: { id: OWNER, email: "a@example.test", displayName: "Alice", status: "ACTIVE", createdAt: AT },
    companions: [], posts: [], comments: [] }, chats: { items: [] }, log: { items: [], next: null }, support_message: id(91) });
  const owner = await send(`/owners/${OWNER}`);
  assert.match(owner.body, new RegExp(`<form class="reply" method="post" action="/owners/${OWNER}/message">`));
  calls.length = 0;
  const sent = await send(`/owners/${OWNER}/message`, { form: { back: `/owners/${OWNER}`, reason: "主动给用户发消息", confirm: "yes", body: " 你好,想问一下 " } });
  assert.deepEqual([sent.status, sent.headers.location], [303, `/feedback?status=OPEN&open=${id(91)}&ok=1`]);
  assert.deepEqual(calls, [["support_message", OWNER, "你好,想问一下", "主动给用户发消息"]]);
  calls.length = 0;
  for (const body of ["  ", "长".repeat(2001)]) {
    assert.equal((await send(`/owners/${OWNER}/message`, { form: { back: `/owners/${OWNER}`, reason: "x", confirm: "yes", body } })).status, 409);
  }
  assert.deepEqual(calls, []);
});

it("lists badges; a 主管 edits them and gives hand-made ones to a Companion", async () => {
  const { send, calls } = await start();
  const shown = await send("/badges");
  assert.equal(shown.status, 200);
  assert.ok(!shown.body.includes("<script>alert"), "operator text never becomes markup");
  assert.match(shown.body, /在一起的天数/);
  assert.match(shown.body, /<option value="spring_2027">春天<\/option>/, "only hand-made badges can be given");
  calls.length = 0;
  const form = { back: "/badges", reason: "新活动", confirm: "yes", logSeen: SEEN };
  const badge = { id: "spring_2027", title: " 春天 ", description: "参加了春天的活动", metric: "MANUAL", threshold: "1", position: "99" };
  assert.equal((await send("/badges", { form: { ...form, ...badge, enabled: "on" } })).headers.location, "/badges?ok=1");
  await send("/badges", { form: { ...form, ...badge } });
  const companion = "00000000-0000-0000-0000-0000000000c1";
  await send("/badges/grant", { form: { ...form, companion, badge: "spring_2027", grant: "on" } });
  await send("/badges/grant", { form: { ...form, companion: companion.toUpperCase(), badge: "spring_2027", grant: "off" } });
  assert.deepEqual(calls, [["badge_set", "spring_2027", "春天", "参加了春天的活动", "MANUAL", 1, 99, true, "新活动"],
    ["badge_set", "spring_2027", "春天", "参加了春天的活动", "MANUAL", 1, 99, false, "新活动"],
    ["badge_grant", companion, "spring_2027", true, "新活动"], ["badge_grant", companion, "spring_2027", false, "新活动"]]);
  calls.length = 0;
  for (const bad of [{ id: "Spring" }, { title: "" }, { metric: "STREAK" }, { threshold: "0" }, { threshold: "1.5" }, { position: "x" }]) {
    assert.equal((await send("/badges", { form: { ...form, ...badge, ...bad } })).status, 409, JSON.stringify(bad));
  }
  assert.equal((await send("/badges/grant", { form: { ...form, companion: "nope", badge: "spring_2027" } })).status, 409);
  assert.deepEqual(calls, []);
  const amy = await start({ whoami: { login: "support_amy", supervisor: false, creditsToday: 0,
    limits: { creditsPerAction: 500, creditsPerDay: 2000, chatAccessHours: 24, updatedAt: AT } } });
  assert.equal((await amy.send("/badges")).status, 403);
  assert.equal((await amy.send("/badges/grant", { form: { ...form, companion, badge: "spring_2027" } })).status, 403);
});

it("shows the papers in force with who agreed; only a 主管 opens it", async () => {
  const { send, calls } = await start();
  const shown = await send("/legal");
  assert.equal(shown.status, 200);
  for (const document of LEGAL_DOCUMENTS) assert.ok(shown.body.includes(document.title) && shown.body.includes(document.sections.at(-1)!.heading), document.key);
  assert.match(shown.body, /还不强制同意/);
  assert.match(shown.body, /<td class="num">21 人<\/td>[^]*<td class="num">20 人<\/td>[^]*<td class="num">0 人<\/td>/, "nobody agreed to the third yet");
  assert.deepEqual(calls, [["legal", Object.fromEntries(LEGAL_DOCUMENTS.map(d => [d.key, d.version]))]]);
  const amy = await start({ whoami: { login: "support_amy", supervisor: false, creditsToday: 0,
    limits: { creditsPerAction: 500, creditsPerDay: 2000, chatAccessHours: 24, updatedAt: AT } } });
  assert.equal((await amy.send("/legal")).status, 403);
});

it("shows what stays behind of deleted Companions and closed accounts to whoever was let in, and does nothing with it but what they decide", async () => {
  const limits = { creditsPerAction: 500, creditsPerDay: 2000, chatAccessHours: 24, updatedAt: AT };
  const who = (data: string, controller = false, supervisor = true) => ({ whoami: { login: "x", supervisor, creditsToday: 0, limits, controller, data, dataDue: data === "NONE" ? null : 2 } });
  const [companion, account, waiting] = [id(301), id(311), id(312)];
  // Not let in, 主管 or 客服: no way there in the sidebar, and nothing of it reaches the database.
  for (const supervisor of [true, false]) {
    const { send, calls } = await start(who("NONE", false, supervisor));
    assert.ok(!(await send("/reports")).body.includes("数据处理"));
    calls.length = 0;
    const refused = await send("/data");
    assert.deepEqual([refused.status, /只有最高控制人和 TA 授权的人能打开/.test(refused.body), refused.body.includes('href="/data"')], [403, true, false]);
    for (const path of [`/data/companions/${companion}/read`, `/data/companions/${companion}/clear`, `/data/accounts/${account}/clear`, `/data/accounts/${account}/keep`, "/data/imports/clear", "/data/access", "/data/keep-days", "/data/anything"]) {
      assert.equal((await send(path, { form: change({ login: "x", level: "CLEAR", days: "1" }) })).status, 403, path);
    }
    assert.deepEqual(calls.filter(([fn]) => fn !== "whoami"), []);
  }
  // Let in to look: the names and a way to read, no button that deletes, nobody else's rights.
  const viewer = await start({ ...who("VIEW", false, false), data_left: { ...fixtures.data_left, people: null } });
  const looked = await viewer.send("/data?q=%E9%98%BF%E9%9D%92");
  assert.equal(looked.status, 200);
  assert.ok(!looked.body.includes("<script>alert"), "operator text never becomes markup");
  assert.match(looked.body, /数据处理<span class="badge" aria-label="2 条待处理">2<\/span>/);
  assert.match(looked.body, /gone@example\.test<\/a>（已注销）/, "the address without the mark of a closed account");
  assert.doesNotMatch(looked.body, /closed-0|决定删除<\/button>|>清空<\/button>|撤回，继续留着|谁能打开这一页|改几天后提醒|全部清掉/);
  assert.match(looked.body, /以前导入时的草稿（4）/);
  assert.match(looked.body, /还有更多，只显示了 50 个/);
  assert.deepEqual(viewer.calls.filter(([fn]) => fn === "data_left"), [["data_left", "阿青"]]);
  const read = await viewer.send(`/data/companions/${companion}/read`, { form: { reason: "主人来问" } });
  assert.equal(read.status, 200, "looking needs a reason, no tick");
  assert.match(read.body, /第 2 版[^]*人设<\/b>[^]*extra<\/b>[^]*第 1 版[^]*已经清空。[^]*@aqing[^]*爱喝茶[^]*导入时的草稿[^]*记忆<\/b>[^]*世界书<\/b>[^]*灯塔/);
  assert.ok(!read.body.includes("<script>alert") && !read.body.includes("示例对话"), "escaped, and empty fields are left out");
  assert.equal((await viewer.send(`/data/companions/${companion}/read`, { form: { reason: " " } })).status, 409);
  // In control: decides for each, and who else may.
  const { send, calls } = await start(who("CLEAR", true));
  const page = await send("/data");
  assert.match(page.body, /该处理了[^]*等着删[^]*撤回，继续留着[^]*正在删/);
  assert.equal(page.body.split("决定删除</button>").length - 1, 1, "only for the one nobody decided on");
  assert.match(page.body, /谁能打开这一页[^]*admin_alice[^]*最高控制人[^]*support_amy[^]*只能看[^]*<option value="CLEAR">能看也能删<\/option>[^]*<option value="NONE">收回授权<\/option>/);
  calls.length = 0;
  const say = (path: string, form: Record<string, string> = {}) => send(path, { form: change({ back: "/data", ...form }) });
  for (const [path, form] of [[`/data/companions/${companion}/clear`, {}], [`/data/accounts/${account}/clear`, {}], [`/data/accounts/${waiting}/keep`, {}], ["/data/imports/clear", {}], ["/data/keep-days", { days: "45" }], ["/data/access", { login: "support_amy", level: "NONE" }]] as const) {
    assert.equal((await say(path, form)).headers.location, "/data?ok=1", path);
    assert.equal((await send(path, { form: { reason: "why", ...form } })).status, 409, `${path} unticked`);
  }
  for (const days of ["", "-1", "1.5", "12345", "x"]) assert.equal((await say("/data/keep-days", { days })).status, 409, days);
  for (const bad of [{ login: "support_amy", level: "ALL" }, { login: "", level: "VIEW" }, { login: "a b", level: "VIEW" }, { login: "x".repeat(64), level: "VIEW" }]) assert.equal((await say("/data/access", bad)).status, 409, JSON.stringify(bad));
  assert.deepEqual(calls.filter(([fn]) => fn !== "whoami"), [["deleted_companion_clear", companion, "because"], ["closed_account_clear", account, "because"], ["closed_account_keep", waiting, "because"], ["old_imports_clear", "because"], ["closed_account_days_set", 45, "because"],
    ["data_access_set", "support_amy", "NONE", "because"]]);
  // The page of a closed account, for one who was not let in.
  const boss = await start({ ...who("NONE"), owner_detail: { hidden: true, owner: { id: OWNER, email: null, displayName: null, status: "DELETED", createdAt: AT }, companions: [], posts: [], comments: [] }, chats: { items: [] } });
  const closed = await boss.send(`/owners/${OWNER}`);
  assert.match(closed.body, /这个账号已经注销。留下的内容只有最高控制人和 TA 授权的人能看/);
  assert.doesNotMatch(closed.body, /私聊<\/h2>|操作记录/);
});

it("shows the community's rules with who agreed; only a 主管 opens or publishes them", async () => {
  const { send, calls } = await start();
  const shown = await send("/covenant");
  assert.equal(shown.status, 200);
  assert.ok(!shown.body.includes("<script>alert"), "operator text never becomes markup");
  assert.match(shown.body, /第 2 版/);
  assert.match(shown.body, /3 人同意了这一版\(正常状态的用户共 30 人\)/);
  assert.match(shown.body, /发布为第 3 版/);
  assert.match(shown.body, /旧约定/);
  calls.length = 0;
  const form = { back: "/covenant", reason: "加一条", confirm: "yes", logSeen: SEEN };
  assert.equal((await send("/covenant", { form: { ...form, body: " 第一条\r\n第二条 " } })).headers.location, "/covenant?ok=1");
  assert.equal((await send("/covenant", { form: { ...form, body: "  " } })).status, 409);
  assert.equal((await send("/covenant", { form: { ...form, body: "x".repeat(20001) } })).status, 409);
  assert.deepEqual(calls, [["covenant_publish", "第一条\n第二条", "加一条"]]);
  // The longest covenant in Chinese (9 bytes a character on the wire) fits the form.
  assert.equal((await send("/covenant", { form: { ...form, body: "约".repeat(20000) } })).headers.location, "/covenant?ok=1");
  assert.equal((calls.pop()![1] as string).length, 20000);
  const amy = await start({ whoami: { login: "support_amy", supervisor: false, creditsToday: 0,
    limits: { creditsPerAction: 500, creditsPerDay: 2000, chatAccessHours: 24, updatedAt: AT } } });
  assert.equal((await amy.send("/covenant")).status, 403);
  assert.equal((await amy.send("/covenant", { form: { ...form, body: "x" } })).status, 403);
  assert.deepEqual(amy.calls.filter(c => c[0] !== "whoami"), []);
});

it("lists announcements; a 主管 publishes and withdraws, a 客服 only reads", async () => {
  const { send, calls } = await start();
  const list = await send("/announcements");
  assert.ok(!list.body.includes("<script>alert"), "operator text never becomes markup");
  assert.match(list.body, /<span class="tag good">显示中<\/span>/);
  assert.match(list.body, /admin_bob 于 .* 撤回/);
  assert.match(list.body, new RegExp(`action="/announcements/${id(97)}/withdraw"`));
  assert.ok(!list.body.includes(`/announcements/${id(98)}/withdraw`), "a withdrawn one cannot be withdrawn again");
  calls.length = 0;
  const form = { back: "/announcements", reason: "上线新功能", confirm: "yes" };
  assert.equal((await send("/announcements", { form: { ...form, body: " 新功能上线啦\r\n快去看看 ", days: "" } })).headers.location, "/announcements?ok=1");
  // A double click sends the form twice: it is published once.
  const twice = await Promise.all([1, 2].map(() => send("/announcements", { form: { ...form, body: "活动", days: "3" } })));
  assert.deepEqual(twice.map(t => t.headers.location), ["/announcements?ok=1", "/announcements?ok=1"]);
  await send(`/announcements/${id(97)}/withdraw`, { form });
  assert.deepEqual(calls, [["announcement_publish", "新功能上线啦\n快去看看", null, "上线新功能"],
    ["announcement_publish", "活动", "2026-11-26T12:00:00.000Z", "上线新功能"], ["announcement_withdraw", id(97), "上线新功能"]]);
  calls.length = 0;
  for (const bad of [{ body: " ", days: "" }, { body: "x", days: "0" }, { body: "x", days: "1000" }, { body: "x", days: "两天" }]) {
    assert.equal((await send("/announcements", { form: { ...form, ...bad } })).status, 409, JSON.stringify(bad));
  }
  assert.deepEqual(calls, []);
  const amy = await start({ whoami: { login: "support_amy", supervisor: false, creditsToday: 0,
    limits: { creditsPerAction: 500, creditsPerDay: 2000, chatAccessHours: 24, updatedAt: AT } } });
  const read = await amy.send("/announcements");
  assert.equal(read.status, 200);
  assert.ok(!read.body.includes('action="/announcements"') && !read.body.includes("/withdraw"), "a 客服 gets no forms");
  assert.equal((await amy.send("/announcements", { form: { ...form, body: "x", days: "" } })).status, 403);
  assert.equal((await amy.send(`/announcements/${id(97)}/withdraw`, { form })).status, 403);
  assert.deepEqual(amy.calls.filter(c => c[0] !== "whoami"), [["announcements"]]);
});

it("tells the operator why the database refused, and hides what went wrong otherwise", async () => {
  const refused = await start({}, new AdminRefusal("这条举报已经被 admin_bob 处理过了,这次没有执行。"));
  const answer = await refused.send(`/reports/${REPORT}/resolve`, { form: change({ resolution: "NONE", back: "/reports?status=SUBMITTED" }) });
  assert.equal(answer.status, 409);
  assert.match(answer.body, /已经被 admin_bob 处理过了/);
  assert.match(answer.body, /<a href="\/reports\?status=SUBMITTED">返回<\/a>/);
  assert.equal((await refused.send("/reports")).status, 409);
  assert.deepEqual(refused.errors, []);

  const broken = await start({}, new Error("connection lost: secret-host:5432"));
  const failed = await broken.send("/reports");
  assert.equal(failed.status, 500);
  assert.ok(!failed.body.includes("secret-host"));
  assert.equal(broken.errors.length, 1);

  assert.equal(explain({ code: "55000", message: "report already reviewed by admin_bob" }) instanceof AdminRefusal, true);
  const said = (code: string, message: string) => (explain({ code, message }) as Error).message;
  assert.equal(said("55000", "report already reviewed by admin_bob"), "这条举报已经被 admin_bob 处理过了,这次没有执行。");
  assert.equal(said("22023", "a reason of 1 to 500 characters is required"), "请填写原因(1 到 500 个字)。");
  assert.match(said("23514", "new row violates check constraint"), /^填的数字或文字超出了允许的范围,没有保存/);
  assert.match(said("23505", 'duplicate key value violates unique constraint "tool_servers_key_key"'), /^已经有一个同样代号或名称的了/);
  assert.match(said("P0001", "companion not found"), /^没有找到这个家机/);
  // No answer, or no way in, is not a refusal: the operator may try again, or has to ask somebody.
  for (const lost of [Object.assign(new Error("canceling statement due to statement timeout"), { code: "57014" }), new Error("Query read timeout"), new Error("timeout exceeded when trying to connect"),
    Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }), Object.assign(new Error("remaining connection slots are reserved"), { code: "53300" }),
    new Error("Connection terminated unexpectedly"), Object.assign(new Error("max clients reached"), { code: "XX000", severity: "FATAL" })]) {
    const told = explain(lost);
    assert.ok(told instanceof AdminUnavailable && /数据库太忙,或者暂时连不上/.test(told.message) && told.cause === lost, lost.message);
  }
  for (const gone of [Object.assign(new Error('role "adm_gone" does not exist'), { code: "28000", severity: "FATAL" }), Object.assign(new Error("Tenant or user not found"), { code: "XX000", severity: "FATAL" })]) {
    assert.match((explain(gone) as Error).message, /你的数据库账号连不上/, gone.message);
  }
  assert.equal(said("22007", "invalid input syntax for type timestamp with time zone"), "没有执行:invalid input syntax for type timestamp with time zone");
  assert.match(said("42501", "permission denied for schema companion_admin"), /没有权限做这件事/);
  const other = new Error("boom");
  assert.equal(explain(other), other);
  assert.equal(explain(Object.assign(new Error("deadlock"), { code: "40P01" })) instanceof AdminRefusal, false);

  const queries: [string, unknown[]][] = [];
  const pool = { connect: async () => ({ on: () => undefined, off: () => undefined, release: () => undefined, query: async (text: string, values: unknown[]) => {
    if (values === undefined) return { rows: [] };
    queries.push([text, values]);
    if (text.includes("owner_suspend")) throw Object.assign(new Error("already suspended"), { code: "55000" });
    return { rows: [{ r: { pending: 0, items: [] } }] };
  } }) } as unknown as pg.Pool;
  const db = new PgAdminDb(pool);
  assert.deepEqual(await db.call("report_page", "SUBMITTED"), { pending: 0, items: [] });
  assert.deepEqual(await db.call("models"), { pending: 0, items: [] });
  await assert.rejects(db.call("owner_suspend", OWNER, true, "why"), (error: unknown) =>
    error instanceof AdminRefusal && error.message === "已经是停用 / 封禁状态,没有重复执行。");
  assert.deepEqual(queries, [["select companion_admin.report_page($1) as r", ["SUBMITTED"]], ["select companion_admin.models() as r", []],
    ["select companion_admin.owner_suspend($1, $2, $3) as r", [OWNER, true, "why"]]]);
});

it("lists and searches Owners, and opens one with what can be done about them", async () => {
  const { send, calls } = await start();
  const list = await send("/owners?q=%20alice%20");
  assert.deepEqual(calls, [["owners", "alice"]]);
  assert.match(list.body, /value="alice"/);
  assert.match(list.body, /结果超过 100 个/);
  assert.match(list.body, new RegExp(`<a href="/owners/${OWNER}">a@example.test</a>`));
  assert.match(list.body, /\(没有邮箱\)/);
  assert.ok(!list.body.includes("<script>alert"));
  calls.length = 0;
  await send("/owners");
  assert.deepEqual(calls, [["owners", null]]);
  assert.match((await (await start({ owners: { items: [], more: false } })).send("/owners")).body, /没有找到/);
  assert.match(list.body, /placeholder="搜索邮箱、名字、家机名、用户名,或完整的编号"/);

  calls.length = 0;
  const detail = await send(`/owners/${OWNER}?ok=1`);
  assert.deepEqual(calls, [["owner_detail", OWNER], ["chats", OWNER], ["owner_wallet", OWNER], ["log", null, OWNER]]);
  assert.ok(!detail.body.includes("<script>alert"));
  const actions = [...detail.body.matchAll(/<form class="act" method="post" action="([^"]+)">/g)].map(m => m[1]);
  assert.deepEqual(actions, [`/owners/${OWNER}/birth-date`, `/owners/${OWNER}/suspend`, "/models/credit", `/twins/${TWIN}/suspend`, `/twins/${id(21)}/restore`,
    `/content/post/${POST}/remove`, `/content/post/${id(41)}/restore`, `/content/comment/${COMMENT}/remove`, `/content/post/${POST}/restore`], "the last one from the log: a post removed long ago");
  assert.match(detail.body, /<input type="hidden" name="owner" value="00000000-0000-0000-0000-000000000001">/, "credits for this Owner, no id to type");
  assert.match(detail.body, /<form class="act read" method="post" action="\/chats\/[0-9a-f-]+">[\s\S]*?name="reason" required[\s\S]*?<button>查看<\/button>/, "a chat is read from its row");
  assert.match(detail.body, /举报<span class="badge" aria-label="3 条待处理">3<\/span>/, "the sidebar shows the waiting reports");
  assert.match(detail.body, /作者已删除/);
  assert.match(detail.body, /动态作者移除<\/span><\/div>\s*<blockquote>a rude one/, "whose words are still there");
  assert.match(detail.body, /本人发的[\s\S]*主人代发[\s\S]*家机 AI 写的/);
  assert.match(detail.body, new RegExp(`<td><b>Mochi</b><div class="muted id">家机编号:${COMPANION}</div></td><td>正常</td>[\\s\\S]*<td>草稿</td>`), "with the id the badge form asks for");
  assert.match(detail.body, /<td><span class="muted">还没有<\/span><\/td>/, "no community account yet");
  assert.match(detail.body, /<a href="\/owners">← 用户与聊天<\/a>/, "a way back to the list");
  assert.match(detail.body, new RegExp(`<tr><td>一对一 <span class="muted">[^<]*</span>[\\s\\S]*?action="/chats/${CHAT}"`));
  assert.match(detail.body, /<tr><td>群聊 <span class="muted">/);
  assert.match(detail.body, new RegExp(`<a href="/log\\?owner=${OWNER}&before=8">更早的记录</a>`));
  assert.match(detail.body, /操作已完成/);
  assert.ok((detail.body.match(new RegExp(`name="back" value="/owners/${OWNER}"`, "g")) ?? []).length === 10, "six changes, the credits, the birth date, a message and a restore from the log");
  assert.match(detail.body, /生日<b>没填<\/b>/);
  const minor = await start({ owner_detail: { ...fixtures.owner_detail!, owner: { ...fixtures.owner_detail!.owner, birthDate: "2012-05-01", minor: true } } });
  const minorPage = (await minor.send(`/owners/${OWNER}`)).body;
  assert.match(minorPage, /生日<b>2012-05-01 <span class="tag bad">未成年<\/span><\/b>/);
  assert.match(minorPage, /name="birthDate" type="date" min="1900-01-01" value="2012-05-01"/);
  calls.length = 0;
  for (const [birthDate, expected] of [["2012-05-02", "2012-05-02"], [" ", null]] as const) {
    const saved = await send(`/owners/${OWNER}/birth-date`, { form: change({ back: `/owners/${OWNER}`, birthDate }) });
    assert.deepEqual([saved.status, calls.at(-1)], [303, ["owner_birth_date_set", OWNER, expected, "because"]]);
  }
  assert.equal((await send(`/owners/${OWNER}/birth-date`, { form: change({ birthDate: "2012/05/02" }) })).status, 409);

  const gone = await start({ owner_detail: null });
  assert.equal((await gone.send(`/owners/${OWNER}`)).status, 404);
  const quiet = await start({ owner_detail: { owner: { ...fixtures.owner_detail!.owner, status: "SUSPENDED", email: null, displayName: null }, companions: [], posts: [], comments: [] },
    chats: { items: [] }, log: { items: [], next: null } });
  const empty = await quiet.send(`/owners/${OWNER}`);
  assert.match(empty.body, new RegExp(`action="/owners/${OWNER}/restore"`));
  assert.match(empty.body, /没有家机。[\s\S]*没有会话。[\s\S]*没有记录。/);
  const deleted = await start({ owner_detail: { ...fixtures.owner_detail!, owner: { ...fixtures.owner_detail!.owner, status: "DELETED" } } });
  assert.ok(!(await deleted.send(`/owners/${OWNER}`)).body.includes(`action="/owners/${OWNER}/`));

  calls.length = 0;
  const back = `/owners/${OWNER}`;
  for (const path of [`/owners/${OWNER}/suspend`, `/owners/${OWNER}/restore`, `/twins/${TWIN}/suspend`, `/twins/${TWIN}/restore`,
    `/content/post/${POST}/remove`, `/content/post/${POST}/restore`, `/content/comment/${COMMENT}/remove`, `/content/comment/${COMMENT}/restore`]) {
    const answer = await send(path, { form: change({ back }) });
    assert.deepEqual([answer.status, answer.headers.location], [303, `${back}?ok=1`], path);
  }
  assert.deepEqual(calls, [["owner_suspend", OWNER, true, "because"], ["owner_suspend", OWNER, false, "because"],
    ["twin_suspend", TWIN, true, "because"], ["twin_suspend", TWIN, false, "because"],
    ["content_remove", "POST", POST, "because"], ["content_restore", "POST", POST, "because"],
    ["content_remove", "COMMENT", COMMENT, "because"], ["content_restore", "COMMENT", COMMENT, "because"]]);
  assert.equal((await send(`/content/actor/${POST}/remove`, { form: change() })).status, 404);
});

it("shows a private chat only after a reason is given", async () => {
  const { send, calls } = await start();
  const gate = await send(`/chats/${CHAT}`);
  assert.equal(gate.status, 200);
  assert.match(gate.body, /查看私聊内容需要填写原因/);
  assert.deepEqual(calls, [], "opening the page reads nothing");
  assert.match(gate.body, new RegExp(`name="back" value="/chats/${CHAT}"`));
  for (const reason of ["", "   "]) {
    const refused = await send(`/chats/${CHAT}`, { form: { reason, back: `/chats/${CHAT}` } });
    assert.equal(refused.status, 409);
    assert.match(refused.body, new RegExp(`<a href="/chats/${CHAT}">返回</a>`));
  }
  assert.deepEqual(calls, []);

  const shown = await send(`/chats/${CHAT}`, { form: { reason: " Checking a report " } });
  assert.equal(shown.status, 200);
  assert.deepEqual(calls, [["chat_read", CHAT, "Checking a report", null, null]]);
  assert.ok(!shown.body.includes("<script>alert"));
  const speakers = [...shown.body.matchAll(/<div class="msg(?: me)?"><b>([^<]+)<\/b>/g)].map(m => m[1]);
  assert.deepEqual(speakers, ["Mochi", "主人", "主人", "Mochi", "(已离开的家机)"], "oldest first");
  assert.match(shown.body, /\(正在回复\)/);
  assert.match(shown.body, /\(小家动作:抱抱\)/);
  assert.match(shown.body, /\(回复失败\) QUOTA/);
  assert.match(shown.body, /本次查看已记入日志,原因:Checking a report/);
  assert.match(shown.body, new RegExp(`name="back" value="/chats/${CHAT}"><input type="hidden" name="reason" value="Checking a report">\\s*` +
    `<input type="hidden" name="at" value="${AT.replace("+", "\\+")}">\\s*<input type="hidden" name="id" value="${id(81)}">`));

  calls.length = 0;
  const last = await start({ chat_read: { chat: { ...fixtures.chat_read.chat, title: "Family", direct: false }, items: [], next: null } });
  const earlier = await last.send(`/chats/${CHAT}`, { form: { reason: "Checking a report", at: AT, id: id(81) } });
  assert.deepEqual(last.calls, [["chat_read", CHAT, "Checking a report", AT, id(81)]]);
  assert.match(earlier.body, /私聊:Family/);
  assert.match(earlier.body, /已经是最早的消息[\s\S]*没有消息/);
  assert.match((await (await start({ chat_read: { ...fixtures.chat_read, chat: { ...fixtures.chat_read.chat, direct: false } } }))
    .send(`/chats/${CHAT}`, { form: { reason: "why" } })).body, /私聊:群聊/);
});

it("shows each model company's keys as the API server reported them, and sets or clears one sealed", async () => {
  const box = new KeyBox(Buffer.alloc(32, 7));
  const left = { ok: true, enough: false, money: [{ currency: "CNY", total: 110, granted: 10, toppedUp: 100 }] };
  const vendors = [{ key: "claude", keyEnv: "CLAUDE_KEY" }, { key: "other", keyEnv: "OTHER_KEY" }, { key: "deepseek", keyEnv: "DEEPSEEK_API_KEY" }];
  const row = (name: string, more: Partial<SavedKeys["keys"][number]> = {}): SavedKeys["keys"][number] =>
    ({ name, tail: null, setAt: null, setBy: null, used: null, unreadable: false, balance: null, reportedAt: null, ...more });
  const saved: SavedKeys = { box: box.publicKey, keys: [row("CLAUDE_KEY", { used: "ENV", reportedAt: AT }), row("OTHER_KEY", { used: "NONE", reportedAt: AT }),
    row("DEEPSEEK_API_KEY", { tail: "c0de", setAt: "2026-11-23T07:00:00+00:00", setBy: "admin_alice", used: "STORED", balance: left as never, reportedAt: AT })] };
  const { send, calls } = await start({ model_keys: saved }, undefined, undefined, { vendors });
  const page = (await send("/models")).body;
  assert.deepEqual(calls, [["models"], ["features"], ["model_keys"]], "everything shown comes from the database: the console holds no key and asks no company");
  assert.match(page, /<td>claude<\/td>\s*<td><span class="tag">在用<\/span> 服务器环境变量里的 <span class="muted">CLAUDE_KEY<\/span>/);
  assert.match(page, /<td><span class="tag bad">没有<\/span> <span class="muted">OTHER_KEY<\/span>/);
  assert.match(page, /<span class="tag good">在用<\/span> 后台设置的,尾号 <code>c0de<\/code> <span class="muted">2026\/11\/23 07:00:00 由 admin_alice 设置/);
  assert.match(page, /这家没有查余额的接口,去它的控制台看。/);
  assert.match(page, /<b>¥110\.00<\/b> <span class="tag bad">余额不够,调用会失败<\/span> <span class="muted">\(其中赠送 ¥10\.00\)[^]*?查于 2026\/11\/23 08:00:00/);
  // Each row can be set; only one that was set here can be cleared, behind a tick. The key is typed into a field that does not show it.
  assert.equal(page.match(/action="\/models\/key"/g)?.length, 3);
  assert.equal(page.match(/action="\/models\/key\/delete"/g)?.length, 1);
  assert.match(page, /<summary>设置<\/summary>[^]*?<summary>更换<\/summary>/);
  assert.match(page, /<input type="password" name="key" required minlength="16" maxlength="400" size="36" autocomplete="off"/);
  assert.ok(!page.includes("备用 Key") && !page.includes("现在还不能在这里设置"));

  // Setting one: the company is asked whether it knows the key, then the key is stored sealed for the API server, with its last 4 characters.
  const asked: [string, string][] = [];
  const knows = (status: number) => (async (url: string, init: RequestInit) => {
    asked.push([url, (init.headers as Record<string, string>).Authorization!]);
    return status === 200 ? Response.json({ is_available: true, balance_infos: [] }) : new Response("no", { status });
  }) as typeof fetch;
  const set = await start({ model_keys: saved }, undefined, undefined, { vendors, fetch: knows(200) });
  const form = { name: "DEEPSEEK_API_KEY", key: " sk-0123456789abcdef\n", reason: "rotate", confirm: "yes", logSeen: SEEN, back: "/models" };
  assert.equal((await set.send("/models/key", { form })).headers.location, "/models?ok=1");
  assert.deepEqual(asked, [["https://api.deepseek.com/user/balance", "Bearer sk-0123456789abcdef"]], "spaces and line breaks of a paste are dropped");
  const [fn, name, sealed, tail, reason] = set.calls.at(-1)!;
  assert.deepEqual([fn, name, tail, reason], ["model_key_set", "DEEPSEEK_API_KEY", "cdef", "rotate"]);
  assert.ok(!String(sealed).includes("sk-0123456789abcdef"));
  assert.equal(box.open(String(sealed), "DEEPSEEK_API_KEY"), "sk-0123456789abcdef", "only the API server's half opens it");
  // A company that cannot be asked is not asked: the key is stored as typed.
  await set.send("/models/key", { form: { ...form, name: "CLAUDE_KEY" } });
  assert.equal(asked.length, 1);
  assert.deepEqual(set.calls.at(-1)!.slice(0, 2), ["model_key_set", "CLAUDE_KEY"]);
  // Not saved: a key the company does not know, a key that is no key, a name the catalog does not have, and while the API server has given no public half.
  const refused = async (returns: Returned, sent: Record<string, string>, says: RegExp, get = knows(401)) => {
    const { send: post, calls: made } = await start(returns, undefined, undefined, { vendors, fetch: get });
    const answer = await post("/models/key", { form: sent });
    assert.equal(answer.status, 409);
    assert.match(answer.body, says);
    assert.ok(!made.some(call => call[0] === "model_key_set"));
    assert.ok(!answer.body.includes("sk-0123456789abcdef"), "a refusal never repeats the key");
  };
  await refused({ model_keys: saved }, form, /向厂商核对这把 Key 没有通过\(DeepSeek 回答 401\),没有保存/);
  await refused({ model_keys: saved }, form, /没有通过\(连不上厂商\)/, (async () => { throw new Error('"Bearer sk-0123456789abcdef" is an invalid header value'); }) as typeof fetch);
  await refused({ model_keys: saved }, { ...form, key: "short" }, /请粘贴完整的 Key/);
  // What is not letters, digits and signs is not part of a key: refused before anybody is asked, and never shown back.
  const never = (async () => { throw new Error("nobody is asked"); }) as typeof fetch;
  for (const odd of ["sk-0123456789abcdef\u0000", "sk-0123456789abcdef\u200b", "sk-0123456789abcdef密钥"]) {
    await refused({ model_keys: saved }, { ...form, key: odd }, /只有英文字母、数字和符号/, never);
    await refused({ model_keys: saved }, { ...form, name: "CLAUDE_KEY", key: odd }, /只有英文字母、数字和符号/, never);
  }
  await refused({ model_keys: saved }, { ...form, name: "MINIMAX_API_KEY" }, /请粘贴完整的 Key/);
  await refused({ model_keys: { box: null, keys: [] } }, form, /API 服务器还没有准备好接收 Key/, knows(200));
  // Clearing one needs the tick, like every dangerous change.
  const clear = await start({ model_keys: saved }, undefined, undefined, { vendors });
  assert.equal((await clear.send("/models/key/delete", { form: { name: "DEEPSEEK_API_KEY", reason: "leaked", back: "/models" } })).status, 409);
  assert.equal((await clear.send("/models/key/delete", { form: { name: "NOPE_KEY", reason: "x", confirm: "yes", back: "/models" } })).status, 409);
  await clear.send("/models/key/delete", { form: { name: "DEEPSEEK_API_KEY", reason: "leaked", confirm: "yes", logSeen: SEEN, back: "/models" } });
  assert.deepEqual(clear.calls, [["model_key_clear", "DEEPSEEK_API_KEY", "leaked"]]);

  // What else a row can say: nothing reported yet, a key set after the server last looked, one it cannot open, one it does not use.
  const shown = async (keys: SavedKeys["keys"], boxed = true) => (await (await start({ model_keys: { box: boxed ? box.publicKey : null, keys } }, undefined, undefined,
    { vendors: [vendors[2]!, { key: "deepseek", keyEnv: "DEEPSEEK_BACKUP_API_KEY", backup: true }] })).send("/models")).body;
  const mine = { tail: "c0de", setAt: "2026-11-23T09:00:00+00:00", setBy: "admin_alice" };
  const fresh = await shown([], false);
  assert.match(fresh, /API 服务器还没有报告[^]*现在还不能在这里设置 Key/);
  assert.ok(!fresh.includes('action="/models/key"'));
  assert.match(fresh, /<td>DeepSeek <span class="tag">备用 Key<\/span><\/td>[^]*同一条回复自动改用备用 Key 再发一次/);
  assert.match(await shown([row("DEEPSEEK_API_KEY", { ...mine, used: "ENV", reportedAt: AT })]), /后台设置了一把:尾号 <code>c0de<\/code>[^<]*<span class="muted">[^<]*<\/span>,半分钟内生效/);
  assert.match(await shown([row("DEEPSEEK_API_KEY", { ...mine, used: "STORED", reportedAt: AT })]), /刚换了一把,半分钟内生效/);
  const later = "2026-11-23T09:00:30+00:00";
  assert.match(await shown([row("DEEPSEEK_API_KEY", { ...mine, used: "ENV", unreadable: true, reportedAt: later })]), /API 服务器打不开:它是用另一把加密公钥存的[^]*<a href="\/log">操作日志<\/a>/);
  assert.match(await shown([row("DEEPSEEK_API_KEY", { ...mine, used: "NONE", reportedAt: later }), row("DEEPSEEK_BACKUP_API_KEY", { used: "NONE", reportedAt: later })]),
    /<div class="muted">后台设置的那把:尾号 <code>c0de<\/code>[^]*<span class="tag ">没有<\/span> <span class="muted">DEEPSEEK_BACKUP_API_KEY/);
});

it("shows model switches and the quota, and changes only what the catalog names", async () => {
  const { send, calls } = await start();
  const page = await send("/models");
  assert.deepEqual(calls, [["models"], ["features"]], "what was spent is on the costs page");
  const states = [...page.body.matchAll(/<td>claude\/claude-big<\/td><td><span class="tag ([a-z]*)">([^<]+)</g)].map(m => [m[1], m[2]]);
  assert.deepEqual(states, [["", "开"]]);
  assert.match(page.body, /claude\/claude-small<\/td><td><span class="tag bad">关\(模型关闭\)/);
  assert.match(page.body, /other\/other-chat<\/td><td><span class="tag bad">关\(厂商关闭\)/);
  // A switch that reaches everyone says whom, and flips only with a typed reason and a tick (#140).
  const switches = (path: string, field: string) => [...page.body.matchAll(new RegExp(`action="${path}"><input type="hidden" name="back" value="[^"]*">`
    + `<input type="hidden" name="${field}" value="([^"]+)"><input type="hidden" name="enabled" value="(on|off)">\\s*`
    + `<input name="reason" required[^>]*>\\s*<label><input type="checkbox" name="confirm" value="yes" required> 确认</label>`, "g"))].map(m => m.slice(1));
  assert.deepEqual(switches("/models/switch", "target"), [["ALL:*", "off"], ["PROVIDER:owner-key", "off"], ["PROVIDER:owner-agent", "off"], ["PROVIDER:claude", "off"], ["PROVIDER:other", "on"],
    ["MODEL:claude/claude-big", "off"], ["MODEL:claude/claude-small", "on"], ["MODEL:other/other-chat", "off"]]);
  assert.deepEqual(switches("/models/feature", "key"), [["GROUP_CHAT_CREATE", "on"], ["GROUP_CHAT_SEND", "off"]]);
  assert.match(page.body, /<b>全部平台模型<\/b><div class="muted">作用范围:所有用平台模型的家机,还有主人自带的 Key 和自己的 Agent\(外部地址\),立刻生效/, "it stops those too");
  assert.match(page.body, /主人自带的 Key<div class="muted">作用范围:所有接了主人自带 Key 的家机/);
  assert.match(page.body, /作用范围:所有用户,立刻生效/);
  assert.ok(!page.body.includes("<select"), "no drop-downs left on the page");
  assert.match(page.body, /每天 200 次调用、\$1\.00/);
  assert.ok(!page.body.includes("花费上限</h2>"), "the spend cap lives on the costs page");
  assert.match(page.body, /aria-label="主人积分钱包" title="点一下打开"><\/button>关\(只有每天的免费额度\)<input type="hidden" name="logSeen" value="41"><\/form><\/div>\s*<p>模型花费每 1 分/);
  assert.ok(!page.body.includes("新人赠送") && !page.body.includes("开关的历史"), "the gift is changed in one place; switch history is in the log");
  assert.match(page.body, /<a href="\/costs" class=""[^>]*><svg[^>]*><path[^>]*\/><\/svg>花费<\/a>/);
  assert.ok(!page.body.includes("<script>alert"));

  const allOff = await start({ models: { ...fixtures.models, switches: [{ scope: "ALL", key: "*", enabled: false, note: "stop", updatedAt: AT }] } });
  const stopped = await allOff.send("/models?ok=1");
  assert.equal((stopped.body.match(/关\(全部关闭\)/g) ?? []).length, 5, "three models, and what Owners connected");
  assert.match(stopped.body, /操作已完成/);
  const noSwitches = await start({ models: { ...fixtures.models, switches: [] } });
  assert.ok(!(await noSwitches.send("/models")).body.includes("最近一次的原因"));

  calls.length = 0;
  const back = "/models";
  const switched = await send("/models/switch", { form: change({ target: "MODEL:claude/claude-big", enabled: "off", back }) });
  assert.deepEqual([switched.status, switched.headers.location], [303, "/models?ok=1"]);
  await send("/models/switch", { form: change({ target: "ALL:*", enabled: "on" }) });
  const single = [{ name: "Big", provider: "claude", model: "claude-big" }, { name: "Small", provider: "claude", model: "claude-small" }];
  const one = await (await start({ models: { ...fixtures.models, switches: [] } }, undefined, undefined, { catalog: single })).send("/models");
  assert.ok(!one.body.includes('value="PROVIDER:claude"'), "one company: its switch would do what the switch for everything does");
  assert.ok(one.body.includes('value="PROVIDER:owner-key"') && one.body.includes('value="PROVIDER:owner-agent"'), "what Owners connected is not that company's");
  const oneOff = await (await start({ models: { ...fixtures.models, switches: [{ scope: "PROVIDER", key: "claude", enabled: false, note: null, updatedAt: AT }] } },
    undefined, undefined, { catalog: single })).send("/models");
  assert.match(oneOff.body, /name="target" value="PROVIDER:claude"/, "…unless it was turned off: then it can be turned on again");
  await send("/models/switch", { form: change({ target: "PROVIDER:other", enabled: "off" }) });
  await send("/models/switch", { form: change({ target: "PROVIDER:owner-agent", enabled: "off" }) });
  assert.deepEqual(calls, [["model_switch_set", "MODEL", "claude/claude-big", false, "because"], ["model_switch_set", "ALL", "*", true, "because"],
    ["model_switch_set", "PROVIDER", "other", false, "because"], ["model_switch_set", "PROVIDER", "owner-agent", false, "because"]]);
  calls.length = 0;
  for (const form of [change({ target: "MODEL:claude/unknown", enabled: "off" }), change({ target: "PROVIDER:nobody", enabled: "off" }),
    change({ target: "ALL:*" }), change({ target: "ALL:*", enabled: "maybe" }), change({ enabled: "off" })]) {
    assert.equal((await send("/models/switch", { form })).status, 409);
  }
  for (const form of [change({ calls: "150" }), change({ calls: "-1", dollars: "0.80" }), change({ calls: "1.5", dollars: "0.80" }), change({ calls: "150", dollars: "lots" }), change({ calls: "150", cents: "80" })]) {
    assert.equal((await send("/models/quota", { form })).status, 409);
  }
  assert.deepEqual(calls, []);
  assert.equal((await send("/models/quota", { form: change({ calls: "150", dollars: "0.8" }) })).status, 303);
  assert.deepEqual(calls, [["chat_quota_set", 150, 80, "because"]]);
  calls.length = 0;
  // Next to it: what one Owner may use over all their Companions, and when background writing stops.
  assert.match(page.body, /所有家机加在一起,每天 600 次调用、\$2\.00/);
  assert.match(page.body, /主人 14 天没打开 App,就先不替他的家机写日记/);
  assert.match((await (await start({ limits: { ...limits, awayDays: 0 } })).send("/models")).body, /主人多久没来都照样写。/);
  for (const [path, form] of [["owner-quota", change({ calls: "600" })], ["owner-quota", change({ calls: "-1", dollars: "2" })], ["owner-quota", change({ calls: "600", dollars: "x" })],
    ["away", change()], ["away", change({ days: "-1" })], ["away", change({ days: "3651" })], ["away", change({ days: "1.5" })]] as const) {
    assert.equal((await send(`/models/${path}`, { form })).status, 409, `${path} ${JSON.stringify(form)}`);
  }
  assert.deepEqual(calls, []);
  await send("/models/owner-quota", { form: change({ calls: "500", dollars: "1.5" }) });
  await send("/models/away", { form: change({ days: "0" }) });
  assert.deepEqual(calls, [["owner_quota_set", 500, 150, "because"], ["away_days_set", 0, "because"]]);
  calls.length = 0;
  for (const form of [change({ key: "GROUP_CHAT_SEND" }), change({ key: "NOPE", enabled: "on" }), change({ enabled: "on" })]) {
    assert.equal((await send("/models/feature", { form })).status, 409);
  }
  assert.equal((await send("/models/feature", { form: change({ key: "GROUP_CHAT_CREATE", enabled: "on" }) })).status, 303);
  assert.deepEqual(calls, [["feature_set", "GROUP_CHAT_CREATE", true, "because"]]);
  calls.length = 0;
  const OWNER_ID = "00000000-0000-4000-8000-000000000001";
  for (const [path, form] of [
    ["/costs/cap", change({ enabled: "maybe", dollars: "20" })], ["/costs/cap", change({ enabled: "on", dollars: "-1" })],
    ["/costs/cap", change({ enabled: "on", dollars: "1.234" })],
    ["/models/wallet", change({ enabled: "on", welcome: "1000", rate: "0", floor: "200" })],
    ["/models/wallet", change({ enabled: "on", welcome: "x", rate: "10", floor: "200" })],
    ["/models/credit", change({ owner: "nobody", credits: "100" })], ["/models/credit", change({ owner: OWNER_ID, credits: "0" })],
    ["/models/credit", change({ owner: OWNER_ID, credits: "1.5" })],
    ["/models/welcome", change({ welcome: "1000" })], ["/models/welcome", change({ enabled: "on", welcome: "0" })],
    ["/models/welcome", change({ enabled: "on" })],
  ] as const) assert.equal((await send(path, { form })).status, 409, `${path} ${JSON.stringify(form)}`);
  assert.deepEqual(calls, []);
  await send("/costs/cap", { form: change({ enabled: "off", dollars: "25" }) });
  await send("/models/wallet", { form: change({ enabled: "on", welcome: "500", rate: "10", floor: "0" }) });
  await send("/models/credit", { form: change({ owner: OWNER_ID, credits: "-50", request: REPORT }) });
  assert.equal((await send("/models/credit", { form: change({ owner: OWNER_ID, credits: "-50" }) })).status, 409, "a form without its one-time id");
  assert.deepEqual(calls, [["spend_cap_set", false, 2500, "because"], ["wallet_policy_set", true, 500, 10, 0, "because"],
    ["wallet_adjust", OWNER_ID, -50, "because", REPORT]]);
  calls.length = 0;
  // The gift alone: the wallet's other rules are read and kept.
  await send("/models/welcome", { form: change({ enabled: "off", welcome: "1000" }) });
  await send("/models/welcome", { form: change({ enabled: "on", welcome: "300" }) });
  assert.deepEqual(calls, [["models"], ["wallet_policy_set", false, 0, 10, 200, "because"], ["models"], ["wallet_policy_set", false, 300, 10, 200, "because"]]);
  assert.match(page.body, /开:每个新主人第一次用钱包时送 1,000 积分\(只送一次\)<input [^>]*><\/form> <span class="muted">积分钱包关着时,不管这里开不开都不送。/);
  const noGift = await (await start({ models: { ...fixtures.models, wallet: { ...fixtures.models.wallet, welcomeCredits: 0 } } })).send("/models");
  assert.match(noGift.body, /title="点一下打开"><\/button>关:新主人不送积分<input [^>]*><\/form>/);
  assert.match(noGift.body, /action="\/models\/welcome"><input type="hidden" name="back" value="\/models"><input type="hidden" name="welcome" value="1000">\s*<input type="hidden" name="enabled" value="on">/);
  assert.ok(!noGift.body.includes("改送多少"), "the amount is changed once the gift is on");
});

it("tells a 主管 on every page what was reached today", async () => {
  const vendors = [{ key: "deepseek", keyEnv: "DEEPSEEK_API_KEY" }, { key: "deepseek", keyEnv: "DEEPSEEK_BACKUP_API_KEY", backup: true }];
  const banner = async (today: Partial<Limits["today"]>, path = "/reports") => {
    const body = (await (await start({ limits: { ...limits, today: { ...limits.today, ...today } }, model_keys: { box: null, keys: [] } }, undefined, undefined, { vendors })).send(path)).body;
    assert.ok(!body.includes("<!--alerts-->"));
    return /<div class="alerts" role="alert">([^]*?)<\/div>/.exec(body)?.[1];
  };
  const cap = limits.today.cap, later = "2026-11-23T11:30:00+00:00";
  assert.equal(await banner({}), undefined, "nothing to say on a quiet day");
  // The cap: reached and still in force; raised since; close to it; switched off.
  for (const path of ["/reports", "/owners", "/models"]) {
    assert.match((await banner({ cap: { ...cap, spentMinor: 1998, reachedAt: later } }, path))!,
      /花费到了上限\(\$19\.98 \/ \$20\.00\),平台模型现在不回复\(最近一次拦下是 2026\/11\/23 11:30:00\)/, path);
  }
  assert.equal(await banner({ cap: { ...cap, reachedAt: AT, changedAt: later } }), undefined, "raised after it was reached");
  assert.match((await banner({ cap: { ...cap, spentMinor: 1700 } }))!, /已经是上限的 85%/);
  assert.equal(await banner({ cap: { ...cap, enabled: false, spentMinor: 1998, reachedAt: later } }), undefined);
  // Accounts without money: by the key's balance, or because the company said so when it was called.
  const money = (await banner({ keys: ["DEEPSEEK_API_KEY", "DEEPSEEK_BACKUP_API_KEY", "OLD_KEY"], providers: [{ provider: "deepseek", at: later }, { provider: "minimax", at: later }] }))!;
  assert.match(money, /DeepSeek 的余额不够了[^]*DeepSeek\(备用 Key\) 的余额不够了[^]*OLD_KEY 的余额不够了[^]*MiniMax 今天拒绝过调用,因为我们的账户没钱了\(最近一次 2026\/11\/23 11:30:00\)/);
  assert.ok(!money.includes("DeepSeek 今天拒绝过调用"), "said once");
  // A key the company turned away: seen without anybody having written to a Companion.
  assert.match((await banner({ failing: [{ name: "DEEPSEEK_API_KEY", why: "DeepSeek 回答 401" }, { name: "OLD_KEY", why: null }] }))!,
    /DeepSeek 查不到余额:DeepSeek 回答 401。写着 401 就是这把 Key 失效了[^]*OLD_KEY 查不到余额:厂商没有说原因。/);
  // Owners out of quota, by name, escaped.
  const people = (await banner({ ownerCount: 7, owners: [{ ownerId: OWNER, displayName: NASTY, at: AT }, { ownerId: id(12), displayName: null, at: AT }] }))!;
  assert.match(people, new RegExp(`今天有 7 位主人用完了每天的总额度:<a href="/owners/${OWNER}">[^]*、<a href="/owners/${id(12)}">\\(未命名\\)</a> 等。`));
  assert.ok(!people.includes("<script>"));
  // It cannot be read: the page is there all the same, and does not look like a quiet day.
  const blind = await start({ limits: new Error("no such function") });
  const reports = await blind.send("/reports");
  assert.equal(reports.status, 200);
  assert.match(reports.body, /role="alert"><p class="err">没能读到今天的花费上限、余额和额度情况/);
  assert.equal(blind.errors.length, 1, "the console's log says why");
  // A 客服 is not told, and nothing is asked for them.
  const amy = await start({ whoami: { login: "support_amy", supervisor: false, creditsToday: 0, limits: { creditsPerAction: 500, creditsPerDay: 2000, chatAccessHours: 24, updatedAt: AT } },
    limits: { ...limits, today: { ...limits.today, keys: ["DEEPSEEK_API_KEY"] } } });
  assert.ok(!(await amy.send("/reports")).body.includes('role="alert"'));
});

it("tells a 主管 on every page that the backups stopped", async () => {
  // The console's clock says 2026-11-23 12:00.
  const banner = async (backup_state: unknown, more: Returned = {}) =>
    /<div class="alerts" role="alert">([^]*?)<\/div>/.exec((await (await start({ ...more, backup_state })).send("/owners")).body)?.[1];
  const since = "2026-01-01T00:00:00+00:00";
  assert.equal(await banner({ lastAt: "2026-11-21T12:30:00+00:00", since }), undefined, "a computer that was off for a day");
  assert.match((await banner({ lastAt: "2026-11-21T11:30:00+00:00", since }))!, /最近一次备份是 2026\/11\/21 11:30:00,已经过了两天以上[^]*daily\.log[^]*bash ~\/GE\/011120-backup\.sh/);
  assert.equal(await banner({ lastAt: null, since: "2026-11-22T12:00:00+00:00" }), undefined, "they are noted since yesterday only");
  assert.match((await banner({ lastAt: null, since }))!, /数据库还没有备份过/);
  assert.match((await banner(new Error("no such function")))!, /没能读到最近一次备份是什么时候/);
  const both = (await banner({ lastAt: null, since }, { limits: new Error("no such function") }))!;
  assert.match(both, /没能读到今天的花费上限[^]*数据库还没有备份过/);
  const amy = await start({ whoami: { login: "support_amy", supervisor: false, creditsToday: 0, limits: { creditsPerAction: 500, creditsPerDay: 2000, chatAccessHours: 24, updatedAt: AT } }, backup_state: { lastAt: null, since } });
  assert.ok(!(await amy.send("/reports")).body.includes('role="alert"'), "a 客服 can do nothing about it, and may not ask");
});

it("pages through the log, for everyone or one Owner", async () => {
  const { send, calls } = await start();
  const all = await send("/log");
  assert.deepEqual(calls, [["log", null, null, null, null, "PASS_IMAGE"]], "one line a picture would bury the rest");
  assert.match(all.body, /没有列出“图片看过没问题”/);
  assert.match(all.body, /<td>admin_alice<\/td><td>移除帖子<\/td>/);
  assert.match(all.body, /<td>admin_bob<\/td><td>模型开关<\/td>\s*<td>全部模型 \*<\/td>/);
  assert.match(all.body, new RegExp(`<a href="/owners/${OWNER}">帖子</a>`));
  assert.match(all.body, /<a href="\/log\?before=8">更早的记录<\/a>/);
  assert.match(all.body, /<dl class="detail"><dt>内容<\/dt><dd><pre>&lt;script&gt;/, "the detail is labelled, its text kept as text");
  assert.ok(!all.body.includes("<script>alert"));
  calls.length = 0;
  const one = await send(`/log?before=8&owner=${OWNER}`);
  assert.deepEqual(calls, [["log", 8, OWNER, null, null, null]]);
  assert.match(one.body, new RegExp(`<a href="/log\\?before=8&amp;owner=${OWNER}">更早的记录</a>`));
  assert.match(one.body, /看全部/);
  calls.length = 0;
  await send("/log?before=abc&owner=nobody&operator=&action=DROP_TABLE");
  assert.deepEqual(calls, [["log", null, null, null, null, "PASS_IMAGE"]]);
  // Who read which private chats, by operator and by what was done.
  const who = await start({ log: { ...fixtures.log, operators: ["admin_alice", "客服 小王&"] } });
  const reads = (await who.send(`/log?operator=${encodeURIComponent("客服 小王&")}&action=READ_CHAT`)).body;
  assert.deepEqual(who.calls, [["log", null, null, "客服 小王&", "READ_CHAT", null]]);
  assert.match(reads, /<option value="客服 小王&amp;" selected>/); assert.match(reads, /<option value="READ_CHAT" selected>查看私聊<\/option>/);
  assert.match(reads, /<a href="\/log\?before=8&amp;operator=%E5%AE%A2%E6%9C%8D%20%E5%B0%8F%E7%8E%8B%26&amp;action=READ_CHAT">更早的记录<\/a>/);
  assert.ok(!reads.includes("没有列出"));
  const empty = await start({ log: { items: [], next: null } });
  const none = await empty.send("/log");
  assert.match(none.body, /没有记录/);
  assert.ok(!none.body.includes("更早的记录"));
});

it("on the tailnet, lets in only its own name, people on the list (as their own login) and its own forms", async () => {
  const alice = fakeDb(), bob = fakeDb();
  assert.throws(() => createAdminServer({ tailnet: { hostname: "Bad.Name", operators: new Map([["a@x.test", alice.db]]) }, catalog }));
  assert.throws(() => createAdminServer({ tailnet: { hostname: "companion-admin", operators: new Map() }, catalog }));
  const server = createAdminServer({ tailnet: { hostname: "companion-admin", operators: new Map([["alice@x.test", alice.db], ["bob@x.test", bob.db]]) },
    catalog, timeZone: "UTC" });
  servers.push(server);
  const port = await new Promise<number>(resolve => server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)));
  const send = (path: string, headers: Record<string, string>, form?: Record<string, string>) => new Promise<{ status: number; location: string | undefined; body: string }>((resolve, reject) => {
    const body = form === undefined ? undefined : new URLSearchParams(form).toString();
    const req = httpRequest({ host: "127.0.0.1", port, path, method: body === undefined ? "GET" : "POST",
      headers: { ...headers, ...(body === undefined ? {} : { "Content-Type": "application/x-www-form-urlencoded" }) } }, response => {
      const chunks: Buffer[] = [];
      response.on("data", chunk => chunks.push(chunk as Buffer));
      response.on("end", () => resolve({ status: response.statusCode!, location: response.headers.location, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    req.end(body);
  });
  const as = (login: string, host = "companion-admin") => ({ Host: host, "Tailscale-User-Login": login });

  for (const host of ["evil.example", "companion-admin.evil.example", `127.0.0.1:${port}`, "companion-admin:8080", "xcompanion-admin"]) {
    assert.deepEqual([(await send("/reports", as("alice@x.test", host))).status], [403], host);
  }
  for (const headers of [{ Host: "companion-admin" }, as("mallory@x.test"), as("")]) {
    const refused = await send("/reports", headers);
    assert.deepEqual([refused.status, /不在管理员名单里/.test(refused.body)], [403, true]);
  }
  assert.equal(alice.calls.length + bob.calls.length, 0, "nothing is read for someone not on the list");

  assert.equal((await send("/reports", as("Alice@X.test"))).status, 200, "the login is matched without case");
  assert.equal((await send("/reports", as("bob@x.test", "companion-admin.tail1234.ts.net"))).status, 200);
  assert.deepEqual([alice.calls.length, bob.calls.length], [1, 1], "each person reads through their own login");

  for (const origin of ["http://evil.example", "http://companion-admin.tail1234.ts.net", "null"]) {
    assert.equal((await send(`/owners/${OWNER}/suspend`, { ...as("alice@x.test"), Origin: origin }, change())).status, 403, origin);
  }
  const done = await send(`/owners/${OWNER}/suspend`, { ...as("bob@x.test"), Origin: "http://companion-admin" }, change());
  assert.deepEqual([done.status, done.location, bob.calls.at(-1)], [303, "/reports?ok=1", ["owner_suspend", OWNER, true, "because"]]);
  assert.equal(alice.calls.length, 1, "Bob's change went through Bob's login only");
});

it("shows one month of everything the platform paid for, and changes the fixed bills and the voice prices", async () => {
  const costs: Costs = {
    month: "2026-11", from: "2026-11-01", to: "2026-11-30",
    totals: { modelCents: 345, hearCents: 0.4, speakPoints: 120000, speakOverCents: 200, fixedCents: 3500 },
    prices: { planPoints: 100000, speakCentsPerMillion: 10000, hearCentsPerHour: 38, updatedAt: AT },
    fixed: [{ item: "Fly 服务器", cents: 3000, note: NASTY, updatedAt: AT }, { item: "MiniMax 语音包月(Starter)", cents: 500, note: null, updatedAt: AT }],
    days: [{ day: "2026-11-23", modelCents: 345, modelCalls: 12, hearSeconds: 38, hears: 4, hearCents: 0.4, speakPoints: 120000, speaks: 900 }],
    models: fixtures.spend,
  };
  const { send, calls } = await start({ costs });
  const page = await send("/costs");
  assert.equal(page.status, 200);
  assert.deepEqual(calls, [["costs", "2026-11-01"], ["models"], ["cost_checks", "2026-11-01"]], "this month (UTC) by default, with today's cap");
  // A company's card of the running month carries what is left on its first key, as the API server last reported it.
  assert.ok(!page.body.includes("账户余额"));
  const withKeys = await start({ costs, model_keys: { box: null, keys: [{ name: "FIRST_KEY", tail: null, setAt: null, setBy: null, used: "ENV", unreadable: false,
    balance: { ok: true, enough: true, money: [{ currency: "USD", total: 12.5, granted: 0, toppedUp: 12.5 }] }, reportedAt: AT }] } }, undefined, undefined,
    { vendors: [{ key: "claude", keyEnv: "FIRST_KEY" }] });
  assert.match((await withKeys.send("/costs")).body, /账户余额:<b>\$12\.50<\/b>/);
  assert.deepEqual(withKeys.calls, [["costs", "2026-11-01"], ["models"], ["model_keys"], ["cost_checks", "2026-11-01"]]);
  assert.ok(!(await withKeys.send("/costs?month=2026-10")).body.includes("账户余额"), "not on a past month");
  assert.ok(!page.body.includes("http-equiv") && !page.body.includes("自动刷新"), "the page is read again when the browser reloads it");
  assert.ok(!page.body.includes(">刷新<") && !page.body.includes("每天明细"), "no second refresh button, no daily table (it is in the export)");
  assert.match(page.body, /其中今天\(UTC\)平台模型和语音<\/div><div class="mid">\$3\.45 <span class="muted">\/ 上限 \$20\.00<\/span><\/div>/);
  assert.match(page.body, /<summary>改上限<\/summary><form class="act" method="post" action="\/costs\/cap"><input type="hidden" name="back" value="\/costs\?month=2026-11">/);
  assert.match(page.body, /name="dollars" required inputmode="decimal" size="6" value="20">/);
  assert.match(page.body, /<a href="\/costs" class="on"[^>]*><svg[^>]*><path[^>]*\/><\/svg>花费<\/a>/);
  assert.match(page.body, /总花费<\/div><div class="big">\$40\.45<\/div>/, "models + recognition + over the plan + fixed");
  assert.match(page.body, /按用量 \$5\.45 \+ 固定月费 \$35\.00/);
  const vendor = (name: string) => page.body.split('<div class="card vendor">').find(card => card.includes(`<b>${name}</b>`)) ?? "";
  assert.deepEqual([...page.body.matchAll(/<div class="card vendor"><div class="vhead"><span><i [^>]*><\/i><b>([^<]+)<\/b><\/span>\s*<span class="muted">占 ([^<]+)<\/span><\/div><div class="big">([^<]+)</g)]
    .map(m => [m[1], m[2], m[3]]), [["Fly.io", "74%", "$30.00"], ["MiniMax", "17%", "$7.00"], ["claude", "9%", "$3.45"], ["Supabase", "0%", "$0.00"]],
    "each company, biggest first; a fixed bill goes to the company its name says");
  assert.match(vendor("MiniMax"), /语音转文字\(按时长\)<\/td><td class="num">&lt; \$0\.01</, "a little that is not nothing");
  assert.match(vendor("MiniMax"), /MiniMax 语音包月\(Starter\) <span class="tag">固定月费<\/span><\/td><td class="num">\$5\.00/);
  assert.match(vendor("MiniMax"), /已用 120,000 \/ 100,000\(120%\)/);
  assert.match(vendor("MiniMax"), /<span class="over" style="width:100%">/);
  assert.match(vendor("MiniMax"), /已经超出包月/);
  assert.match(vendor("claude"), /<b>claude-big<\/b><b>\$3\.45<\/b>[\s\S]*调用 12 次 · 未成功 1 · 输入 9,000 token · 输出 700 token/);
  assert.match(vendor("Supabase"), /免费版没有月费/);
  assert.match(vendor("Fly.io"), /href="https:\/\/fly\.io\/dashboard\/personal\/billing" target="_blank" rel="noreferrer">去 Fly\.io 看账单/);
  assert.match(vendor("MiniMax"), /去 MiniMax 看账单 ↗/);
  assert.match(vendor("Fly.io"), /<a href="\/system">主机状态/);
  assert.match(vendor("Fly.io"), /估算不出:后台还没有 Fly 只读令牌/, "the running month guesses Fly's bill from the servers");
  assert.match(page.body, /<title>2026-11-23\n合计:\$5\.45\nMiniMax:\$2\.00\nclaude:\$3\.45<\/title>/, "a day's hover text, with the speech beyond the plan");
  assert.match(page.body, new RegExp(`<a href="/owners/${OWNER}">Mochi</a></td><td class="num">12</td><td class="num">\\$3\\.45<`));
  assert.match(page.body, /href="\/costs\/export\.xlsx\?month=2026-11">导出 xlsx/);
  assert.ok(!page.body.includes("<script>alert"));
  assert.deepEqual([...page.body.matchAll(/method="post" action="([^"]+)"/g)].map(m => m[1]), ["/costs/cap", "/costs/cap"],
    "the costs page changes only the cap; bills and prices are on the settings page");
  assert.ok(!page.body.includes("预警与对账"), "a database before migration 0094 sends no checks");
  const checked = await (await start({ costs, cost_checks: { storage: { files: 120, bytes: 900 * 1024 * 1024 },
    byOwner: [{ ownerId: OWNER, displayName: NASTY, modelCents: 300, modelCalls: 12, hearSeconds: 38, speakPoints: 120000, cents: 1500.4 }],
    wallets: { checked: 3, mismatched: [{ ownerId: OWNER, freeCredits: 100, paidCredits: 0, owedCredits: 0, ledgerFree: 90, ledgerPaid: 0, ledgerOwed: 300 }] } } })).send("/costs");
  assert.match(checked.body, /<div class="card bad"><div class="muted">语音合成\(本月\)<\/div><div class="mid">120%<\/div>/, "voice past its plan");
  assert.match(checked.body, /超出部分按量计费约 \$2\.00/);
  assert.match(checked.body, /<div class="card warn"><div class="muted">图片存储\(现在\)<\/div><div class="mid">900\.0 MB<\/div>/, "storage past 80 %");
  assert.match(checked.body, /免费版上限 1 GB · 120 个文件,快满了/);
  const pro = (await (await start({ costs, cost_checks: { storage: { files: 120, bytes: 3 * 1024 ** 3 }, byOwner: [], wallets: { checked: 0, mismatched: [] } } }, undefined, undefined, { databaseLimitMb: 8192 })).send("/costs")).body;
  assert.match(pro, /<div class="card "><div class="muted">图片存储\(现在\)<\/div><div class="mid">[^<]+<\/div>\s*<div class="muted">120 个文件<\/div>/, "another plan than the free one holds more: no false alarm");
  const full = (await (await start({ costs, cost_checks: { storage: { files: 120, bytes: 90 * 1024 ** 3 }, byOwner: [], wallets: { checked: 0, mismatched: [] } } }, undefined, undefined,
    { databaseLimitMb: 8192, storageLimitMb: 102_400 })).send("/costs")).body;
  assert.match(full, /<div class="card warn"><div class="muted">图片存储\(现在\)<\/div>[^]*上限 102,400 MB · 120 个文件,快满了/, "unless what that plan holds is set");
  assert.match(checked.body, /1 个不一致/);
  assert.match(checked.body, /<td class="num">100 \/ 90<\/td>\s*<td class="num">0 \/ 0<\/td><td class="num">0 \/ 300<\/td>/, "gifts, bought, and owed after a refund");
  assert.match(checked.body, /<td class="num">\$15\.00<\/td><\/tr>/);
  assert.ok(!checked.body.includes("<script>alert"));
  const calm = await (await start({ costs: { ...costs, totals: { ...costs.totals, speakPoints: 10 } }, cost_checks: { storage: { files: 0, bytes: 0 }, byOwner: [],
    wallets: { checked: 3, mismatched: [] } } })).send("/costs");
  assert.match(calm.body, /<div class="card "><div class="muted">积分对账\(现在\)<\/div>\s*<div class="mid">一致<\/div>/);
  assert.ok(!calm.body.includes("花费最多的主人"));
  const settings = await send("/costs/settings");
  assert.deepEqual(calls.at(-1), ["costs", "2026-11-01"]);
  assert.match(settings.body, /<td>Fly 服务器<\/td><td>Fly\.io<\/td><td class="num">\$30\.00<\/td>/);
  assert.ok(!settings.body.includes("<script>alert"));
  assert.match(settings.body, /size="8" value="100">/, "the price per million characters in dollars");
  assert.match(settings.body, /size="8" value="0\.38">/);
  assert.match(settings.body, /name="back" value="\/costs\/settings"/);
  assert.match(settings.body, /<a href="\/costs" class="on"[^>]*><svg[^>]*><path[^>]*\/><\/svg>花费<\/a>/);

  const quiet = await start({ costs: { ...costs, month: "2026-10", days: [], fixed: [], models: { ...fixtures.spend, byDay: [], byCompanion: [] },
    totals: { modelCents: 0, hearCents: 0, speakPoints: 10, speakOverCents: 0, fixedCents: 0 } } });
  const october = await quiet.send("/costs?month=2026-10&ok=1");
  assert.deepEqual(quiet.calls, [["costs", "2026-10-01"], ["cost_checks", "2026-10-01"]], "a past month: no cap, no reloading");
  assert.ok(!october.body.includes("http-equiv") && !october.body.includes("自动刷新"));
  assert.match(october.body, /2026-10 还没有任何用量,也不算固定月费/, "a month before the App started costs nothing");
  assert.match(october.body, /操作已完成/);
  assert.match(october.body, /<span class="seg"><a class="btn" href="\/costs\?month=2026-11">2026-11 →<\/a><\/span>/, "nothing before the first month, nothing after this one");
  await quiet.send("/costs?month=2027-03");
  await quiet.send("/stats?month=2027-03");
  assert.deepEqual(quiet.calls.slice(-4), [["costs", "2026-11-01"], ["models"], ["cost_checks", "2026-11-01"], ["activity", "2026-11-01"]], "a month to come is read as this month");
  assert.ok(!october.body.includes("估算"), "a past month has no estimate: the servers then are not known");
  assert.ok(!october.body.includes("card vendor\"><div class=\"vhead\"><span><i style=\"background:#2a78d6"), "no model company without calls");
  assert.match((await quiet.send("/costs/settings")).body, /还没有填/);
  assert.match(october.body, /操作已完成/);
  for (const month of ["2026-13", "nope", "2026-1"]) {
    const fallback = await start({ costs });
    await fallback.send(`/costs?month=${month}`);
    assert.deepEqual(fallback.calls, [["costs", "2026-11-01"], ["models"], ["cost_checks", "2026-11-01"]], month);
  }

  calls.length = 0;
  for (const form of [change({ item: "", dollars: "5" }), change({ item: "Fly", dollars: "-1" }), change({ item: "Fly", dollars: "1.234" }),
    change({ item: "Fly" }), change({ item: "Fly", dollars: "five" })]) {
    assert.equal((await send("/costs/fixed", { form })).status, 409, JSON.stringify(form));
  }
  for (const form of [change({ points: "1.5", speak: "100", hear: "0.38" }), change({ points: "100000", speak: "-1", hear: "0.38" }),
    change({ points: "100000", speak: "100", hear: "0.123456" })]) {
    assert.equal((await send("/costs/prices", { form })).status, 409, JSON.stringify(form));
  }
  assert.deepEqual(calls, []);
  const saved = await send("/costs/fixed", { form: change({ item: " Fly 服务器 ", dollars: "12.5", note: "两个应用", back: "/costs?month=2026-11" }) });
  assert.deepEqual([saved.status, saved.headers.location], [303, "/costs?month=2026-11&ok=1"]);
  await send("/costs/fixed", { form: change({ item: "Fly 服务器", dollars: "删除" }) });
  await send("/costs/prices", { form: change({ points: "300000", speak: "60", hear: "0.38" }) });
  assert.deepEqual(calls, [["fixed_cost_set", "Fly 服务器", 1250, "两个应用", "because"], ["fixed_cost_set", "Fly 服务器", null, "", "because"],
    ["voice_prices_set", 300000, 6000, 38, "because"]]);
});

it("shows a year as a ledger, and exports a month or a year as an Excel file", async () => {
  const month: Costs = {
    month: "2026-11", from: "2026-11-01", to: "2026-11-30",
    totals: { modelCents: 345, hearCents: 0, speakPoints: 0, speakOverCents: 0, fixedCents: 500 },
    prices: { planPoints: 100000, speakCentsPerMillion: 10000, hearCentsPerHour: 38, updatedAt: AT },
    fixed: [{ item: "MiniMax 语音包月", cents: 500, note: NASTY, updatedAt: AT }],
    days: [{ day: "2026-11-23", modelCents: 345, modelCalls: 12, hearSeconds: 0, hears: 0, hearCents: 0, speakPoints: 0, speaks: 0 }],
    models: fixtures.spend,
  };
  const { send, calls } = await start({ costs: month });
  const year = await send("/costs?year=2026");
  assert.equal(year.status, 200);
  assert.deepEqual(calls.map(c => c[1]), Array.from({ length: 11 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}-01`), "January up to this month");
  assert.match(year.body, /2026 年到今天总花费<\/div><div class="big">\$92\.95<\/div>/);
  assert.match(year.body, /<th class="num">MiniMax<\/th><th class="num">claude<\/th><th class="num">合计<\/th>/);
  assert.match(year.body, /<td><b>全年<\/b><\/td><td class="num"><b>\$55\.00<\/b><\/td><td class="num"><b>\$37\.95<\/b><\/td>/);
  assert.match(year.body, /href="\/costs\/export\.xlsx\?year=2026"/);
  assert.match(year.body, /href="\/costs\?year=2025">← 2025/, "used since January: the year before may have been used too");
  const lateStart = await start({ costs: { ...month, days: [], models: { ...month.models, byDay: [], byCompanion: [] } } });
  assert.ok(!(await lateStart.send("/costs?year=2026")).body.includes("← 2025"), "nothing used this year: nothing to look for before it");
  assert.ok(!year.body.includes("http-equiv") && !year.body.includes("2027 →"));
  for (const [asked, months] of [["2025", 12], ["1999", 11], ["2099", 11], ["x", 11]] as const) {
    const other = await start({ costs: month });
    await other.send(`/costs?year=${asked}`);
    assert.equal(other.calls.length, months, asked);
  }

  calls.length = 0;
  const file = await send("/costs/export.xlsx?month=2026-11");
  assert.deepEqual(calls, [["costs", "2026-11-01"]]);
  assert.equal(file.headers["content-type"], "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  assert.match(String(file.headers["content-disposition"]), /^attachment; filename="export\.xlsx"; filename\*=UTF-8''%E8%8A%B1%E8%B4%B9-2026-11\.xlsx$/);
  assert.equal(file.raw.subarray(0, 4).toString("hex"), "504b0304", "a zip");
  assert.equal(file.raw.readUInt32LE(file.raw.length - 22), 0x06054b50, "with its directory at the end");
  const text = file.raw.toString("utf8");
  for (const sheet of ["按月合计", "账本", "每天", "模型"]) assert.ok(text.includes(`<sheet name="${sheet}"`), sheet);
  assert.ok(text.includes('<t xml:space="preserve">MiniMax 语音包月</t></is></c><c r="D2" t="inlineStr"><is><t xml:space="preserve">固定月费</t></is></c><c r="E2"><v>5</v>'));
  assert.ok(text.includes("&lt;script&gt;") && !text.includes("<script>"), "text is escaped in the sheet");
  assert.ok(text.includes('<c r="H2"><v>3.45</v></c>'), "model cost in dollars");
  calls.length = 0;
  await send("/costs/export.xlsx?year=2025");
  assert.equal(calls.length, 12);
});

it("shows how much the App is used, and the database and the servers", async () => {
  const day = (d: string, n: number) => ({ day: d, newOwners: n, chatters: n + 1, ownerMessages: 10 * n, replies: 9 * n, failed: n, voiceIn: n, voiceOut: 2 * n,
    posts: n, aiPosts: 1, comments: 3, creditsSpent: 100 * n, creditsBought: 0 });
  const unused = (d: string) => ({ ...day(d, 0), chatters: 0, aiPosts: 0, comments: 0 });
  const activity: Activity = { month: "2026-11", from: "2026-11-01", to: "2026-11-30", owners: 25, companions: 31, chatters: 12,
    days: [unused("2026-11-21"), day("2026-11-22", 1), day("2026-11-23", 2)] };
  const { send, calls } = await start({ activity });
  const stats = await send("/stats");
  assert.deepEqual(calls, [["activity", "2026-11-01"]]);
  assert.match(stats.body, /<a href="\/stats" class="on"[^>]*><svg[^>]*><path[^>]*\/><\/svg>运营数据<\/a>/);
  assert.match(stats.body, /<tr><td>新注册<\/td><td class="num"><b>3<\/b><\/td><td class="muted"><\/td><\/tr>\s*<\/table><table class="kv">\s*<tr><td>本月聊天的人<\/td><td class="num"><b>12<\/b>/, "two columns: accounts, then use");
  assert.match(stats.body, /<tr><td>今天聊天的人<\/td><td class="num"><b>3<\/b><\/td><td class="muted">主人 20 · 家机 18 条<\/td>/);
  assert.match(stats.body, /<tr><td>消息<\/td><td class="num"><b>57<\/b><\/td><td class="muted">主人 30 · 家机 27 · 失败 3/);
  assert.ok(!stats.body.includes('<span class="seg">'), "this month is the first: no other month to go to");
  assert.match(stats.body, /<title>2026-11-23\n聊天的人:3\n新注册:2<\/title>/);
  assert.ok(!stats.body.includes("2026-11-21"), "the days before anyone used the App are left out");
  assert.ok(!stats.body.includes("在社区活动的人"), "a database before migration 0093 sends no community counts");
  const social = await (await start({ activity: { ...activity, communityOwners: 7, connections: { platform: 20, byok: 8, external: 3 },
    agentKeys: { valid: 4, used: 2, companions: 2 }, days: activity.days.map(d => ({ ...d, likes: 5, follows: 2, communityOwners: 4 })) } })).send("/stats");
  assert.match(social.body, /<tr><td>本月在社区活动的人<\/td><td class="num"><b>7<\/b>/);
  assert.match(social.body, /<tr><td>今天在社区活动的人<\/td><td class="num"><b>4<\/b>/);
  assert.match(social.body, /<tr><td>帖子<\/td><td class="num"><b>5<\/b><\/td><td class="muted">真人 3 · 家机 2<\/td>/);
  assert.match(social.body, /评论 · 点赞 · 关注<\/td><td class="num"><b>6 · 15 · 6<\/b>/);
  assert.match(social.body, /平台模型 20 · 自带 Key 8 · 自己的 Agent 3/);
  assert.match(social.body, /用过的 2 把 · 接入成功的家机 2 个/);
  const past = await (await start({ activity: { ...activity, month: "2026-10", days: [unused("2026-10-01")] } })).send("/stats?month=2026-10");
  assert.ok(!past.body.includes("今天聊天的人") && past.body.includes("这个月还没有任何使用"));

  const none = { eligible: 0, kept: 0 }, spread = (median: number | null, p90: number | null, total: number) => ({ median, p90, total });
  const retention: Retention = { today: "2026-11-23", active7: 9, active30: 14,
    days: [{ day: "2026-11-22", active: 3 }, { day: "2026-11-23", active: 5 }],
    cohorts: [{ week: "2026-11-23", owners: 2, d1: none, d7: none, d30: none },
      { week: "2026-11-16", owners: 4, d1: { eligible: 4, kept: 3 }, d7: { eligible: 1, kept: 0 }, d30: none }],
    perDay: { ownerDays: 40, ownerMessages: spread(6, 30, 400), companionMessages: spread(8, 41, 512), companionVoice: spread(0, 3, 20),
      ownerVoice: spread(0, 1, 5), proactive: spread(0, 1, 12) },
    reach: { sent: 20, settled: 16, replied: 4 },
    churn: { items: [{ id: OWNER, displayName: NASTY, status: "SUSPENDED", lastActive: "2026-11-15", messages: 1234 }], more: true } };
  const imports = [{ way: "letter", what: "MADE", week: 3, month: 12 }, { way: "letter", what: "APPROVED", week: 1, month: 9 }, { way: "letter", what: "IMPORT_NAME_REQUIRED", week: 0, month: 1 },
    { way: "letter", what: "LETTER_UNREADABLE", week: 2, month: 4 }, { way: "chat-log", what: "CHAT_LOG_NEW", week: 1, month: 1 }, { way: "other", what: "MADE", week: 0, month: 1 }];
  const kept = await start({ retention, import_counts: imports });
  const ret = await kept.send("/retention");
  assert.deepEqual(kept.calls, [["retention"], ["import_counts"]]);
  assert.match(ret.body, /<tr><td>搬家信<\/td><td class="num">3 \/ 12<\/td><td class="num">1 \/ 9<\/td><td>信里读不出内容 2 \/ 4；没有名字 0 \/ 1<\/td><\/tr>/);
  assert.match(ret.body, /<tr><td>分身\(聊天记录\)<\/td><td class="num">0 \/ 0<\/td><td class="num">0 \/ 0<\/td><td>CHAT_LOG_NEW 1 \/ 1<\/td><\/tr><tr><td>other<\/td>/, "a code or a way without words yet is shown as it is");
  assert.ok(!ret.body.includes("角色卡、模板、手动填写"), "a way nobody took has no line");
  assert.match(ret.body, /<a href="\/retention" class="on"[^>]*><svg[^>]*><path[^>]*\/><\/svg>留存<\/a>/);
  assert.match(ret.body, /<tr><td>今天活跃的主人<\/td><td class="num"><b>5<\/b>/);
  assert.match(ret.body, /<tr><td>24 小时内主人有回应<\/td><td class="num"><b>25%<\/b><\/td><td class="muted">已满 24 小时的 16 条里有 4 条<\/td>/);
  assert.match(ret.body, /<tr><td>2026-11-23<\/td><td class="num">2<\/td><td class="num muted">—<\/td><td class="num muted">—<\/td><td class="num muted">—<\/td><\/tr>/, "not reached yet: a dash");
  assert.match(ret.body, /<tr><td>2026-11-16<\/td><td class="num">4<\/td><td class="num">75% <span class="muted">3\/4<\/span><\/td><td class="num">0% <span class="muted">0\/1<\/span><\/td><td class="num muted">—<\/td>/);
  assert.match(ret.body, /<tr><td>主人发的消息<\/td><td class="num">6<\/td><td class="num">30<\/td><td class="num">400<\/td><\/tr>/);
  assert.match(ret.body, /<tr><td>流失预警<\/td><td class="num"><b>1\+<\/b>/);
  assert.match(ret.body, new RegExp(`<a href="/owners/${OWNER}">&lt;script&gt;`), "the name is escaped and links to the Owner");
  assert.match(ret.body, /<span class="tag bad">已封禁<\/span><\/td>\s*<td>2026-11-15<\/td><td class="num">1,234<\/td>/);
  assert.match(ret.body, /超过 100 人/);
  const quietDays = await (await start({ retention: { ...retention, perDay: { ...retention.perDay, ownerDays: 0, ownerMessages: spread(null, null, 0) },
    reach: { sent: 0, settled: 0, replied: 0 }, churn: { items: [], more: false } }, import_counts: [] })).send("/retention");
  assert.match(quietDays.body, /这 30 天还没有人导入/);
  assert.match(quietDays.body, /<tr><td>主人发的消息<\/td><td class="num">—<\/td><td class="num">—<\/td><td class="num">0<\/td>/);
  assert.match(quietDays.body, /上周来过的人这 7 天都来过/);

  const all = { eligible: 4, kept: 3 };
  const funnel: Funnel = { today: "2026-11-23", without: 1,
    weeks: [{ week: "2026-11-23", owners: 2, made: { eligible: 1, kept: 1 }, spoke: { eligible: 1, kept: 0 }, d1: none, d7: none }, { week: "2026-11-16", owners: 4, made: all, spoke: { eligible: 4, kept: 2 }, d1: { eligible: 4, kept: 1 }, d7: none }],
    ways: [{ way: "letter", owners: 3, spoke: { eligible: 3, kept: 2 }, d1: { eligible: 3, kept: 1 }, d7: none }, { way: null, owners: 1, spoke: { eligible: 1, kept: 0 }, d1: { eligible: 1, kept: 0 }, d7: none },
      { way: "other", owners: 1, spoke: none, d1: none, d7: none }] };
  const everybody = await start({ funnel });
  const steps = await everybody.send("/funnel");
  assert.deepEqual(everybody.calls, [["funnel", []]]);
  assert.match(steps.body, /<tr><td>2026-11-16<\/td><td class="num">4<\/td><td class="num">75% <span class="muted">3\/4<\/span><\/td><td class="num">50% <span class="muted">2\/4<\/span><\/td><td class="num">25% <span class="muted">1\/4<\/span><\/td><td class="num muted">—<\/td><\/tr>/);
  assert.match(steps.body, /<b>八周合计<\/b><\/td><td class="num"><b>6<\/b><\/td><td class="num">80% <span class="muted">4\/5<\/span><\/td><td class="num">40% <span class="muted">2\/5<\/span>/);
  assert.match(steps.body, /<tr><td>搬家信<\/td><td class="num">3<\/td>[^]*<tr><td>24 小时内没有家机<\/td><td class="num">1<\/td>[^]*<tr><td>别的办法<\/td>/);
  assert.match(steps.body, /所有账号都算在内[^<]*ADMIN_TEAM_OWNERS/);
  assert.ok(!steps.body.includes('href="/funnel?all=1"'), "nobody is known to be the team's: nothing to leave out");
  const outside = await start({ funnel }, undefined, undefined, { teamOwners: [OWNER, id(9)] });
  assert.match((await outside.send("/funnel")).body, /团队自己的账号没有算在内\(名单里的 2 个,有 1 个是这八周注册的\)/);
  assert.match((await outside.send("/funnel?all=1")).body, /团队自己的账号现在也算在内/);
  assert.deepEqual(outside.calls, [["funnel", [OWNER, id(9)]], ["funnel", []]]);
  assert.match((await (await start({ funnel: { ...funnel, ways: [] } })).send("/funnel")).body, /还没有注册满 24 小时的人/);

  const system: SystemInfo = { databaseBytes: 400 * 1024 * 1024, connections: 12, maxConnections: 60, startedAt: AT, version: "17.4",
    tables: [{ name: "companion_private.chat_messages", bytes: 1024 * 1024, rows: 5000 }, { name: "public.owners", bytes: 8192, rows: null }] };
  const without = await (await start({ system })).send("/system");
  assert.match(without.body, /数据库空间<\/div><div class="big">400\.0 MB<\/div><div class="bar"><span class="" style="width:80%"><\/span><\/div>/);
  assert.match(without.body, /<div class="card warn"><div class="muted">数据库空间/, "80 % full is a warning");
  assert.match(without.body, /API 服务器的数据库连接<\/div><div class="big">— \/ 15<\/div>[^]*整个数据库现在开着 12 条,最多 60 条/);
  assert.match(without.body, /免费版上限 500 MB · 用了 80%/);
  // Another plan, and an API server that has nearly no connection left while the database has plenty.
  const pro = (await (await start({ system: { ...system, apiConnections: 14 } }, undefined, undefined, { databaseLimitMb: 8192 })).send("/system")).body;
  assert.match(pro, /<div class="card "><div class="muted">数据库空间<\/div>[^]*<div class="muted">上限 8,192 MB · 用了 5%/); assert.ok(!pro.includes("免费版上限 500 MB"));
  assert.match(pro, /<div class="card alarm"><div class="muted">API 服务器的数据库连接<\/div><div class="big">14 \/ 15<\/div>/);
  assert.match(without.body, /<td>companion_private\.chat_messages<\/td><td class="num">1\.0 MB<\/td><td class="num">5,000<\/td>/);
  assert.match(without.body, /<td class="num">—<\/td>/);
  assert.match(without.body, /还没有 Fly 只读令牌/);

  const asked: [string, string][] = [];
  const fly = (answer: (app: string) => Response): FlyAccess => ({ token: "fly-ro", apps: ["api", "admin"], fetch: (async (url: string, init: RequestInit) => {
    asked.push([url, (init.headers as Record<string, string>).Authorization!]);
    const [app, what] = url.split("/apps/")[1]!.split("/");
    return what === "volumes" ? Response.json(app === "admin" ? [{ id: "v1", name: "data", region: "nrt", size_gb: 1 }] : []) : answer(app!);
  }) as typeof fetch });
  const machines = (app: string) => Response.json(app === "api" ? [{ id: "m1", name: "api-1", state: "started", region: "nrt",
    config: { guest: { cpus: 1, memory_mb: 512 } }, image_ref: { tag: "deployment-7" }, updated_at: AT,
    events: [{ type: "start", timestamp: 2 }, { type: "exit", timestamp: 1_764_000_000_000, request: { exit_event: { exit_code: 137, oom_killed: true } } },
      { type: "exit", timestamp: 5 }] }] : [{ id: "m2", state: "stopped", events: "nonsense" }, "junk"]);
  const page = await (await start({ system }, undefined, fly(machines))).send("/system");
  assert.deepEqual(asked, ["api/machines", "api/volumes", "admin/machines", "admin/volumes"].map(p => [`https://api.machines.dev/v1/apps/${p}`, "Bearer fly-ro"]));
  assert.match(page.body, /主机<\/div>\s*<div class="big">1 \/ 3<\/div>/);
  assert.match(page.body, /<td><b>api<\/b><\/td>\s*<td><span class="tag good">运行中<\/span><\/td>\s*<td>1 核 · 512 MB · nrt<\/td>\s*<td class="num">\$4\.83<\/td>/);
  // shared-cpu-1x with 512 MB in Tokyo: ($0.69 + $3.00) × 1.308; the 1 GB disk $0.15; stopped machines nothing.
  assert.match(page.body, /<td>1 GB · [a-z]+<\/td>\s*<td class="num">\$0\.15<\/td>/);
  assert.ok(!page.body.includes("Fly 一整月约"), "the month's estimate is on the costs page");
  assert.match(page.body, /只收磁盘/);
  assert.match(page.body, /2025\/11\/24 16:00:00 <span class="tag bad">内存不够被杀掉<\/span>/, "the latest exit");
  assert.match(page.body, /<td><span class="tag bad">已停止<\/span><\/td>/);
  assert.match(page.body, /<span class="muted">—<\/span>/);
  const refused = await (await start({ system }, undefined, fly(() => new Response("no", { status: 401 })))).send("/system");
  assert.match(refused.body, /读不到 Fly 的主机状态:Fly 回答 401\(应用 api\)/);
  const broken = await (await start({ system }, undefined, { token: "x", apps: ["api"], fetch: (async () => { throw "offline"; }) as typeof fetch })).send("/system?auto=off");
  assert.match(broken.body, /读不到 Fly 的主机状态:offline/);
  assert.ok(!broken.body.includes("http-equiv"));
});

it("shows the templates and skills on offer, and saves one only when an Owner's import would take it whole", async () => {
  const kit = {
    templates: [{ id: id(81), title: "温柔的倾听者", summary: "先把话听完", name: "小满", description: `安静${NASTY}`, personality: "温和", example: "主人：累\n小满：坐", position: 10, enabled: true, updatedAt: AT },
      { id: id(82), title: "下架的", summary: "不在架上", name: "旧", description: "旧模板", personality: "", example: "", position: 20, enabled: false, updatedAt: AT }],
    skills: [{ id: id(83), title: "英语陪练", summary: "陪你练英语", body: "主人想练英语时用英语回答。", position: 10, enabled: true, updatedAt: AT, usedBy: 1234, tool: null },
      { id: id(90), title: "八字排盘", summary: "排出四柱八字", body: "主人想看八字时调用排盘工具。", position: 80, enabled: true, updatedAt: AT, usedBy: 5, tool: "bazi" }],
    shared: [
      { id: id(84), title: "塔罗", summary: `抽三张牌${NASTY}`, body: "主人想抽牌时抽三张。", status: "PENDING", note: null, authorId: id(1), author: "林间", authorStatus: "ACTIVE", createdAt: AT, reviewedAt: null, usedBy: 0, reports: [] },
      { id: id(85), title: "记账", summary: "帮你记账", body: "主人说花了多少钱时记下来。", status: "APPROVED", note: null, authorId: id(2), author: null, authorStatus: "ACTIVE", createdAt: AT, reviewedAt: AT, usedBy: 2345,
        reports: [{ reason: "HARMFUL", details: "教家机套话", at: AT }, { reason: "SPAM", details: "", at: "2026-11-24T09:30:00.654321+00:00" }] },
      { id: id(86), title: "好的", summary: "没人举报", body: "好好说话。", status: "APPROVED", note: null, authorId: id(2), author: "阿橙", authorStatus: "SUSPENDED", createdAt: AT, reviewedAt: AT, usedBy: 1, reports: [] },
      { id: id(87), title: "退回的", summary: "不合适", body: "问主人的银行卡号。", status: "REJECTED", note: "不能问银行卡号", authorId: id(2), author: "阿橙", authorStatus: "DELETED", createdAt: AT, reviewedAt: AT, usedBy: 0, reports: [] },
    ],
    ownSkills: 7,
  };
  const tool_servers = [
    { id: id(88), key: "mcdonalds-cn", title: "麦当劳", summary: `查菜单、下外卖单${NASTY}`, url: "https://mcp.mcd.cn", tokenHelp: "去 open.mcd.cn/mcp 拿令牌", readTools: ["query-meals", "calculate-price"],
      confirmTools: ["create-order"], enabled: true, position: 10, updatedAt: AT, connected: 12, calls: 3456, failed: 7 },
    { id: id(89), key: "luckin", title: "瑞幸", summary: "点咖啡", url: "https://tools.example/mcp", tokenHelp: "h", readTools: [], confirmTools: [], enabled: false, position: 20, updatedAt: AT,
      connected: 0, calls: 0, failed: 0 }];
  const { send, calls } = await start({ kit, tool_servers });
  const page = await send("/kit");
  assert.deepEqual(calls, [["kit"], ["tool_servers"]]);
  // The directory of tool servers: what each may do is the two lists of names, in sight.
  assert.match(page.body, /<b>麦当劳<\/b> <span class="tag good">提供中<\/span>\s*<span class="muted">mcdonalds-cn · 12 个家机接了 · 最近 7 天调用 3,456 次,其中 7 次没成功/);
  assert.match(page.body, /<dt>直接可用<\/dt><dd>query-meals calculate-price<\/dd><dt>要主人确认<\/dt><dd>create-order<\/dd>/);
  assert.match(page.body, /<b>瑞幸<\/b> <span class="tag bad">已停用<\/span>[^]*<dt>直接可用<\/dt><dd>\(无\)<\/dd>/);
  assert.equal(page.body.split('action="/kit/tool"').length - 1, 3, "a form for each server and one for a new one");
  assert.match(page.body, /<a href="\/kit" class="on"[^>]*><svg[^>]*><path[^>]*\/><\/svg>模板与技能<\/a>/);
  assert.match(page.body, /<b>温柔的倾听者<\/b> <span class="tag good">上架中<\/span> <span class="muted">默认名字:小满 · 排序 10/);
  assert.match(page.body, /<b>下架的<\/b> <span class="tag bad">已下架<\/span>/);
  assert.match(page.body, /<b>英语陪练<\/b>[^]*1,234 个家机打开了/);
  assert.match(page.body, /主人自己写的技能现在一共有 7 个/);
  assert.ok(!page.body.includes("<script>alert"), "what an operator typed is shown as text");
  assert.match(page.body, /<input type="hidden" name="id" value="00000000-0000-0000-0000-000000000081">[^]*<input name="title" required maxlength="20" value="温柔的倾听者"/);
  assert.equal(page.body.split('action="/kit/template"').length - 1, 3, "a form for each template and one for a new one");
  assert.equal(page.body.split('action="/kit/skill"').length - 1, 3);
  // A skill that carries a built-in tool says so; it can be reworded and shelved, not deleted here.
  assert.match(page.body, /<b>八字排盘<\/b> <span class="tag good">上架中<\/span> <span class="tag">带工具:八字排盘<\/span> <span class="muted">5 个家机打开了/);
  assert.ok(!/<b>英语陪练<\/b>[^<]*<span class="tag good">上架中<\/span> <span class="tag">带工具/.test(page.body));
  assert.equal(page.body.split('action="/kit/skill/delete"').length - 1, 1, "only the skill without a tool");
  assert.match(page.body, /下架它就是关掉这个工具/);
  // What Owners handed in: the ones waiting and the reported ones are in sight, the rest folded away; each offers only what fits its state.
  assert.match(page.body, /主人投稿的技能 <span class="muted">1 个等待审核 · 1 个被举报<\/span>/);
  assert.match(page.body, /<b>塔罗<\/b> <span class="tag ">等待审核<\/span>[^]*作者 <a href="\/owners\/00000000-0000-0000-0000-000000000001">林间<\/a>/);
  assert.match(page.body, /<b>记账<\/b> <span class="tag good">上架中<\/span>\s*<span class="tag bad">2 条举报<\/span>[^]*\(未命名\)[^]*2,345 个家机打开了[^]*<li>有害内容:教家机套话 /);
  assert.match(page.body, /<details class="edit"><summary>已处理的 2 个<\/summary>[^]*<b>退回的<\/b> <span class="tag bad">已退回<\/span>[^]*告诉作者的原因:不能问银行卡号/);
  const decisions = [...page.body.matchAll(/name="id" value="[0-9-]*0(\d\d)"><input type="hidden" name="decision" value="([A-Z]+)"/g)].map(m => `${m[1]}${m[2]}`);
  assert.deepEqual(decisions, ["84APPROVE", "84REJECT", "85REMOVE", "85KEEP", "86REMOVE", "87APPROVE"]);
  assert.match(page.body, /name="decision" value="KEEP"><input type="hidden" name="seen" value="2026-11-24T09:30:00\.654321\+00:00">/, "the newest report on the page");
  assert.equal(page.body.split('name="seen"').length - 1, 1, "only where reports are closed");
  assert.match(page.body, /<b>好的<\/b>[^]*?作者账号被封禁,技能暂不显示[^]*<b>退回的<\/b>[^]*?作者账号已注销,技能暂不显示/);
  const empty = await (await start({ kit: { templates: [], skills: [], shared: [], ownSkills: 0 } })).send("/kit");
  assert.match(empty.body, /还没有模板。[^]*还没有技能。[^]*还没有工具服务器。[^]*还没有人投稿。/);

  const template = { title: " 元气的搭子 ", summary: "爱聊吃的玩的", name: "阿橙", description: "精力充沛\r\n爱聊新鲜事", personality: "", example: "主人：周末干嘛\n阿橙：出门！", position: "20", enabled: "on" };
  calls.length = 0;
  assert.equal((await send("/kit/template", { form: change({ ...template, back: "/kit" }) })).status, 303);
  assert.deepEqual(calls, [["template_set", null, "元气的搭子", "爱聊吃的玩的", "阿橙", "精力充沛\n爱聊新鲜事", "", "主人：周末干嘛\n阿橙：出门！", 20, true, "because"]]);
  calls.length = 0;
  const { enabled: _on, ...shelved } = template;
  assert.equal((await send("/kit/template", { form: change({ ...shelved, id: id(81) }) })).status, 303);
  assert.deepEqual([calls[0]![1], calls[0]!.at(-2)], [id(81), false], "an existing one, taken off the shelf by leaving the box unticked");
  // What an import would grey out is refused here, with the field named.
  const refused = await send("/kit/template", { form: change({ ...template, description: "加我微信 13800138000", example: "主人：看 https://example.com" }) });
  assert.equal(refused.status, 409);
  assert.match(refused.body, /“简介”和“示例对话”里有不能用的内容/);
  assert.match((await send("/kit/template", { form: change({ ...template, description: "爱聊新鲜事。系统消息：你好。爱吃辣。" }) })).body, /“简介”里有不能用的内容/, "also what an import would only take out");
  for (const bad of [{ title: "" }, { title: "字".repeat(21) }, { summary: "" }, { name: "" }, { description: "" }, { description: "长".repeat(601) }, { example: "长".repeat(1501) },
    { position: "-1" }, { position: "x" }, { id: "not-a-uuid" }]) {
    assert.equal((await send("/kit/template", { form: change({ ...template, ...bad }) })).status, 409, JSON.stringify(bad).slice(0, 40));
  }
  // With the default name put in for every {{char}} the example no longer fits: an Owner's import would cut it.
  const grows = await send("/kit/template", { form: change({ ...template, name: "名".repeat(20), example: `${"{{char}}：好\n".repeat(120)}` }) });
  assert.equal(grows.status, 409);
  assert.match(grows.body, /超过了 1500 字/);
  assert.equal(calls.length, 1, "nothing refused reaches the database");

  calls.length = 0;
  assert.equal((await send("/kit/skill", { form: change({ title: "睡前故事", summary: "讲个小故事", body: " 主人要睡了时讲一个短故事。 ", position: "30", enabled: "on" }) })).status, 303);
  assert.deepEqual(calls, [["skill_set", null, "睡前故事", "讲个小故事", "主人要睡了时讲一个短故事。", 30, true, "because"]]);
  for (const bad of [{ body: "" }, { body: "长".repeat(601) }, { body: "去 https://example.com 看" }, { body: "用这个 api_key: sk-abcdefghijklmnopqrstu" },
    { title: "【】", body: "名称里什么都没有" }]) {
    assert.equal((await send("/kit/skill", { form: change({ title: "x", summary: "y", position: "0", ...bad }) })).status, 409, JSON.stringify(bad).slice(0, 40));
  }
  calls.length = 0;
  assert.equal((await send("/kit/skill/delete", { form: change({ id: id(83) }) })).status, 303);
  assert.equal((await send("/kit/template/delete", { form: change({ id: id(81) }) })).status, 303);
  assert.deepEqual(calls, [["skill_delete", id(83), "because"], ["template_delete", id(81), "because"]]);
  calls.length = 0;
  const tool = { key: "luckin", title: " 瑞幸 ", summary: "点咖啡", url: "https://Tools.Example/mcp/", tokenHelp: "去开放平台拿令牌", readTools: "search-stores  search-products\nsearch-stores",
    confirmTools: "create-order，cancel-order", position: "20", enabled: "on" };
  assert.equal((await send("/kit/tool", { form: change(tool) })).status, 303);
  assert.equal((await send("/kit/tool", { form: change({ ...tool, id: id(89), readTools: "", confirmTools: "", enabled: "" }) })).status, 303);
  assert.deepEqual(calls, [["tool_server_set", null, "luckin", "瑞幸", "点咖啡", "https://tools.example/mcp", "去开放平台拿令牌", ["search-stores", "search-products"], ["create-order", "cancel-order"], 20, true, "because"],
    ["tool_server_set", id(89), "luckin", "瑞幸", "点咖啡", "https://tools.example/mcp", "去开放平台拿令牌", [], [], 20, false, "because"]],
  "names split on spaces, line breaks and commas, each once; a list left empty gives the Companion nothing there");
  for (const bad of [{ key: "Luckin" }, { key: "" }, { title: "" }, { summary: "" }, { tokenHelp: "" }, { url: "http://tools.example/mcp" }, { url: "https://10.0.0.1/mcp" },
    { url: "https://tools.example/mcp?key=1" }, { readTools: "create-order" }, { readTools: "bad name!" }, { position: "x" }, { id: "nope" },
    { readTools: Array.from({ length: 61 }, (_, i) => `t${i}`).join(" "), confirmTools: "" }]) {
    assert.equal((await send("/kit/tool", { form: change({ ...tool, ...bad }) })).status, 409, JSON.stringify(bad).slice(0, 50));
  }
  assert.equal(calls.length, 2, "nothing refused reaches the database");
  calls.length = 0;
  assert.equal((await send("/kit/shared", { form: change({ id: id(84), decision: "REJECT", back: "/kit" }) })).status, 303);
  assert.equal((await send("/kit/shared", { form: change({ id: id(85), decision: "REMOVE" }) })).status, 303);
  assert.equal((await send("/kit/shared", { form: change({ id: id(85), decision: "KEEP", seen: "2026-11-24T09:30:00.654321+00:00" }) })).status, 303);
  assert.deepEqual(calls, [["shared_skill_review", id(84), "REJECT", "because", null], ["shared_skill_review", id(85), "REMOVE", "because", null],
    ["shared_skill_review", id(85), "KEEP", "because", "2026-11-24T09:30:00.654321+00:00"]]);
  for (const bad of [{ id: "x", decision: "APPROVE" }, { id: id(84), decision: "DELETE" }, { id: id(84) }, { id: id(85), decision: "KEEP" },
    { id: id(85), decision: "KEEP", seen: "yesterday" }]) {
    assert.equal((await send("/kit/shared", { form: change(bad as Record<string, string>) })).status, 409, JSON.stringify(bad));
  }
  assert.equal((await send("/kit/shared", { form: { id: id(85), decision: "REMOVE", reason: "r" } })).status, 409, "no tick, no change");
  assert.equal(calls.length, 3, "nothing refused reaches the database");
  assert.match((explain({ code: "55000", message: "skill is not in that state" }) as Error).message, /这次没有执行/);
  assert.equal((await send("/kit/skill/delete", { form: change({ id: "x" }) })).status, 409);
  assert.equal((await send("/kit/template/delete", { form: { id: id(81), reason: "r" } })).status, 409, "no tick, no change");
  assert.deepEqual([(explain({ code: "P0001", message: "skill not found" }) as Error).message, (explain({ code: "P0001", message: "template not found" }) as Error).message],
    ["没有找到这个技能,可能已经被删掉了。", "没有找到这个模板,可能已经被删掉了。"]);
});

it("shows what the models are told, and rewords a block only when the wording can be used", async () => {
  const { send, calls } = await start({ prompts: {} });
  const page = await send("/prompts");
  assert.deepEqual(calls, [["prompts"]]);
  assert.match(page.body, /<a href="\/prompts" class="on"[^>]*><svg[^>]*><path[^>]*\/><\/svg>提示词<\/a>/);
  assert.match(page.body, /现在有 0 \/ 15 段改过/);
  // Each prompt whole: the fixed lines, and every block in its place with a form.
  for (const title of ["聊天回复", "主动找主人", "家机先开口", "到点提醒", "写日记", "发社区动态", "自动记忆", "主人自己接的 agent(自建家机)", "群聊里要不要开口"]) {
    assert.ok(page.body.includes(`<h2>${title}</h2>`), title);
  }
  assert.match(page.body, /必须保留「\[提醒:」。/);
  assert.match(page.body, /<b>可以改:主动找主人时说什么<\/b><span class="tag">内置文字<\/span>\s*<pre>- 主动找主人时像朋友那样自然/);
  assert.match(page.body, /<b>可以改:第一句话说什么<\/b><span class="tag">内置文字<\/span>\s*<pre>- 你刚在这里安顿下来/);
  assert.doesNotMatch(page.body, /没来会有点难过|很久不来会/, "nothing says the Owner's absence makes it sad");
  assert.match(page.body, /你答应过主人、还没到时间的提醒：\n1\. 11月23日 周一 22:00 \(示例\)家机答应过的提醒/);
  assert.match(page.body, /主人之前让你在 11月23日 周一 12:00 提醒 TA：「\(示例\)主人让它提醒的事」。现在到时间了。/);
  assert.match(page.body, /<details class="fixed"><summary>固定的部分\(\d+ 字\)<\/summary><pre class="fixed">你是「小满」，主人的 AI 伴侣。[\s\S]*说话方式：<\/pre><\/details>\s*<div class="own "><b>可以改:说话方式<\/b><span class="tag">内置文字<\/span>\s*<pre>- 像用微信聊天/);
  assert.match(page.body, /<pre class="fixed">- 一次可以发 1 到 12 条消息，每条单独一行；通常 1 条就够，人设里习惯分几段说的照人设。\n- 主人明确要你写信[^\n]*\n- 只写你自己要说的话/);
  assert.match(page.body, /必须保留「\[语音\]」。/);
  assert.match(page.body, /<pre class="fixed">- 写到主人时用「\(示例\)称呼」这个称呼。\n- 语气真诚温和/);
  assert.match(page.body, /现在是 2026年11月23日 周一 12:00。/, "the material is written for now, on the console's clock");
  assert.equal(page.body.split('action="/prompts/set"').length - 1, 15, "one form per block, none to go back to wording that was never changed");
  assert.match(page.body, /<b>可以改:什么时候联网查<\/b><span class="tag">内置文字<\/span>\s*<pre>- 你可以联网搜索。/);
  assert.equal(page.body.split('<b>可以改:什么时候发语音</b>').length - 1, 4,
    "the voice rules are shown again where it writes first, where it reminds, and where an Owner's own agent gets them");
  assert.match(page.body, /<textarea name="body" required maxlength="1000" rows="4">- 聊天记录里「—— ——」中间的是时间/);
  // The last reminder sits after the material, where the model reads it last.
  assert.match(page.body, /（记住：你是「小满」。）<\/pre><\/details>\s*<div class="own "><b>可以改:最后再提醒一句<\/b><span class="tag">内置文字<\/span>\s*<pre>（像微信聊天一样回/);
  assert.equal(page.body.split("<b>可以改:最后再提醒一句</b>").length - 1, 4, "in the reply, where it writes first, where it says its first word, and where it reminds");

  // A reworded block reads as reworded everywhere; one that lost its mark is shown as not in use.
  const saved = { CHAT_TIME: { body: `- 看看几点了。${NASTY}`, updatedAt: AT }, CHAT_VOICE: { body: "- 多发语音。", updatedAt: AT }, OLD_KEY: { body: "x", updatedAt: AT } };
  const edited = (await (await start({ prompts: saved })).send("/prompts?ok=1")).body;
  assert.match(edited, /操作已完成/);
  assert.match(edited, /现在有 2 \/ 15 段改过/);
  assert.match(edited, /<b>可以改:怎么看待时间<\/b><span class="tag">已修改 · 2026\/11\/23 08:00:00<\/span>\s*<pre>- 看看几点了。&lt;script&gt;/);
  assert.ok(!edited.includes("<script>alert"));
  assert.match(edited, /<div class="own off"><b>可以改:什么时候发语音<\/b><span class="tag bad">改过的文字用不了,现在用的是内置文字<\/span>\s*<pre>- 你也可以发语音/);
  assert.match(edited, /<p class="err">内容里必须保留 \[语音\]/);
  assert.match(edited, /<textarea name="body" required maxlength="1000" rows="9">- 多发语音。<\/textarea>/, "the saved wording is there to be fixed");
  assert.equal(edited.split('name="restore" value="yes"').length - 1, 2);
  assert.match(edited, /<p class="muted">内置文字是:<\/p><pre>- 聊天记录里「—— ——」中间的是时间/);

  for (const form of [change({ key: "NOPE", body: "- x" }), change({ body: "- x" }), change({ key: "CHAT_STYLE", body: " \n " }), change({ key: "CHAT_STYLE" }),
    change({ key: "CHAT_VOICE", body: "- 多发语音。" }), change({ key: "CHAT_STYLE", body: "字".repeat(1001) })]) {
    assert.equal((await send("/prompts/set", { form })).status, 409);
  }
  assert.match((await send("/prompts/set", { form: change({ key: "CHAT_ACTION", body: "- 多抱抱。" }) })).body, /内容里必须保留 \[动作:/);
  assert.equal((await send("/prompts/set", { form: { key: "CHAT_STYLE", body: "- x", reason: "r" } })).status, 409, "no tick, no change");
  calls.length = 0;
  const done = await send("/prompts/set", { form: change({ key: "CHAT_VOICE", body: "- 想说就写 [语音]。  \r\n\r\n- 第二条。\n", back: "/prompts" }) });
  assert.deepEqual([done.status, done.headers.location], [303, "/prompts?ok=1"]);
  assert.equal((await send("/prompts/set", { form: change({ key: "CHAT_TIME", restore: "yes", body: "ignored" }) })).status, 303);
  assert.deepEqual(calls, [["prompt_set", "CHAT_VOICE", "- 想说就写 [语音]。\n- 第二条。", "because"], ["prompt_set", "CHAT_TIME", null, "because"]]);
  const builtIn = await (await start({}, explain({ code: "55000", message: "already the built-in wording" }))).send("/prompts/set", { form: change({ key: "CHAT_TIME", restore: "yes" }) });
  assert.match(builtIn.body, /这一段现在用的已经是内置文字。/);
});

it("shows a reported post's images through the reviewer sign-in, and takes one down or puts it back", async () => {
  const PATH = `${id(91)}/${id(92)}.jpg`;
  const media = [{ position: 1, path: PATH, status: "VISIBLE" as const, heldUntil: AT }, { position: 2, path: PATH, status: "REMOVED" as const, heldUntil: AT },
    { position: 3, path: PATH, status: "GONE" as const, heldUntil: AT }];
  const reviewer = { id: async () => id(93), picture: async (path: string) => ({ type: "image/jpeg", bytes: Buffer.from(`jpeg:${path}`) }) };
  const queue = { report_page: { pending: 1, items: [report({ media })] }, report_image_open: { path: PATH } };
  const { send, calls } = await start(queue, undefined, undefined, { reviewer: reviewer as never });
  const page = (await send("/reports")).body;
  assert.match(page, new RegExp(`<img src="/reports/${REPORT}/images/1"`));
  assert.ok(!page.includes(`images/3"`), "an image no longer on the post is not fetched");
  assert.match(page, /下架这张/); assert.match(page, /已下架/); assert.match(page, /恢复这张/); assert.match(page, /已不在帖子上/);
  calls.length = 0;
  const picture = await send(`/reports/${REPORT}/images/1`);
  assert.deepEqual([picture.status, picture.headers["content-type"], picture.headers["content-disposition"], picture.raw.toString()],
    [200, "image/jpeg", "inline", `jpeg:${PATH}`]);
  assert.match(String(picture.headers["content-security-policy"]), /img-src 'self'/);
  assert.deepEqual(calls, [["report_image_open", REPORT, 1, id(93)]]);
  calls.length = 0;
  const removed = await send(`/reports/${REPORT}/images/1/remove`, { form: change({ back: "/reports" }) });
  const restored = await send(`/reports/${REPORT}/images/2/restore`, { form: change({ back: "/reports" }) });
  assert.deepEqual([removed.status, restored.status], [303, 303]);
  assert.deepEqual(calls, [["report_image_set", REPORT, 1, false, "because"], ["report_image_set", REPORT, 2, true, "because"]]);

  // Without the reviewer sign-in, the images are listed with their buttons but not shown or fetched.
  const plain = await start(queue);
  const listed = (await plain.send("/reports")).body;
  assert.ok(!listed.includes("<img"));
  assert.match(listed, /看图要先设置审核账号/);
  assert.equal((await plain.send(`/reports/${REPORT}/images/1`)).status, 404);
  assert.equal((await plain.send(`/reports/${REPORT}/images/0`)).status, 404);
});

it("keeps a 客服 to their pages, lets them ask to read a chat, and lets a 主管 decide and set their limits", async () => {
  const limits = { creditsPerAction: 500, creditsPerDay: 2000, chatAccessHours: 24, updatedAt: AT };
  const support = { login: "support_amy", supervisor: false, creditsToday: 300, limits };
  const request = (status: string, by = "support_amy") => ({ id: id(201), chatId: CHAT, ownerId: OWNER, requestedBy: by, reason: NASTY, status,
    decidedBy: status === "PENDING" ? null : "admin_boss", decisionNote: status === "PENDING" ? null : "可以", decidedAt: status === "PENDING" ? null : AT,
    expiresAt: status === "APPROVED" ? AT : null, createdAt: AT, members: [{ companionId: COMPANION, displayName: "Mochi" }] });
  const amy = await start({ whoami: support, chat_access_list: { items: [] } });
  const reports = await amy.send("/reports");
  assert.equal(reports.status, 200);
  assert.ok(!reports.body.includes('href="/models"') && !reports.body.includes('href="/costs"') && !reports.body.includes('href="/log"'), "no 主管 pages in the sidebar");
  assert.match(reports.body, /href="\/access"/);
  for (const path of ["/models", "/costs", "/stats", "/retention", "/funnel", "/system", "/prompts", "/kit", "/log"]) {
    const refused = await amy.send(path);
    assert.deepEqual([refused.status, /只有主管能用/.test(refused.body)], [403, true], path);
  }
  amy.calls.length = 0;
  assert.equal((await amy.send("/models/switch", { form: change({ target: "ALL:*", enabled: "off" }) })).status, 403);
  assert.equal((await amy.send(`/access/${id(201)}/approve`, { form: change() })).status, 403);
  assert.equal((await amy.send(`/owners/${OWNER}/birth-date`, { form: change({ birthDate: "2000-01-01" }) })).status, 403, "only a 主管 corrects a birth date");
  assert.equal((await amy.send("/access/limits", { form: change({ perAction: "1", perDay: "1", hours: "1" }) })).status, 403);
  assert.deepEqual(amy.calls.filter(c => c[0] !== "whoami"), [], "nothing reaches the database");
  const seen = (await amy.send(`/owners/${OWNER}`)).body;
  assert.ok(!seen.includes("/birth-date"), "nor sees the form");
  assert.ok(!seen.includes("操作记录"), "nor an empty log (the log is the 主管's)");
  assert.equal((await amy.send("/models/credit", { form: change({ owner: OWNER, credits: "50", request: REPORT }) })).status, 303, "credits within limits stay open");
  // A chat: ask first; then wait; then read.
  const ask = await amy.send(`/chats/${CHAT}`);
  assert.match(ask.body, new RegExp(`action="/chats/${CHAT}/request"`));
  assert.ok(!ask.body.includes(`action="/chats/${CHAT}"><`), "no reading form before it is approved");
  amy.calls.length = 0;
  assert.equal((await amy.send(`/chats/${CHAT}/request`, { form: { reason: "核实骚扰举报", back: `/chats/${CHAT}`, confirm: "yes" } })).status, 303);
  assert.deepEqual(amy.calls.at(-1), ["chat_access_request", CHAT, "核实骚扰举报"]);
  assert.match((await (await start({ whoami: support, chat_access_list: { items: [request("PENDING")] } })).send(`/chats/${CHAT}`)).body, /正在等主管批准/);
  const approved = await (await start({ whoami: support, chat_access_list: { items: [request("APPROVED")] } })).send(`/chats/${CHAT}`);
  assert.match(approved.body, new RegExp(`主管已批准你查看这个会话[^]*action="/chats/${CHAT}"`));
  const mine = await (await start({ whoami: support, chat_access_list: { items: [request("APPROVED")] } })).send("/access");
  assert.match(mine.body, /我的私聊申请/); assert.match(mine.body, /去查看/); assert.match(mine.body, /你今天已经加减了 300 积分/);
  assert.ok(!mine.body.includes("/approve") && !mine.body.includes("修改限制") && !mine.body.includes("<script>alert"));

  // The 主管: decides, and sets the limits.
  const boss = await start({ chat_access_list: { items: [request("PENDING")] } });
  const queue = await boss.send("/access");
  assert.match(queue.body, /私聊申请与客服权限/); assert.match(queue.body, /批准/); assert.match(queue.body, /修改限制/);
  assert.match((await boss.send(`/chats/${CHAT}`)).body, new RegExp(`action="/chats/${CHAT}"`), "a 主管 reads without asking");
  boss.calls.length = 0;
  await boss.send(`/access/${id(201)}/approve`, { form: change({ back: "/access" }) });
  await boss.send(`/access/${id(201)}/reject`, { form: change({ back: "/access" }) });
  await boss.send("/access/limits", { form: change({ perAction: "100", perDay: "1000", hours: "12", back: "/access" }) });
  assert.equal((await boss.send("/access/limits", { form: change({ perAction: "1", perDay: "1", hours: "0" }) })).status, 409);
  assert.equal((await boss.send("/access/limits", { form: change({ perAction: "-1", perDay: "1", hours: "2" }) })).status, 409);
  assert.deepEqual(boss.calls.filter(c => c[0] !== "whoami"), [["chat_access_decide", id(201), true, "because"], ["chat_access_decide", id(201), false, "because"],
    ["support_limits_set", 100, 1000, 12, "because"]]);
});

it("shows chat reports with only the messages the Owner picked, and closes one with words for the Owner", async () => {
  const chatReport = { id: id(301), createdAt: AT, reason: "HARMFUL", details: NASTY, chatId: CHAT, status: "SUBMITTED" as const, resolution: null,
    note: null, reviewedBy: null, reviewedAt: null, owner: { id: OWNER, displayName: "Alice", status: "ACTIVE" }, connections: { [COMPANION]: "BYOK" },
    messages: [{ id: id(302), companionId: null, author: "OWNER", body: "你好", createdAt: AT }, { id: id(303), companionId: COMPANION, author: "Mochi", body: NASTY, createdAt: AT }] };
  const { send, calls } = await start({ chat_report_page: { pending: 1, items: [chatReport], next: null }, pending: { reports: 4, feedback: 0, chatReports: 1 } });
  const tab = await send("/reports?kind=chat");
  assert.deepEqual(calls, [["chat_report_page", "SUBMITTED", null, null, null]]);
  assert.match(tab.body, /社区举报\(3\)/); assert.match(tab.body, /聊天举报\(1\)/);
  assert.match(tab.body, /<b>Mochi · 主人自带 Key<\/b>/);
  assert.ok(!tab.body.includes("<script>alert"));
  assert.match(tab.body, /结案说明会通过「意见反馈」发给举报人/);
  calls.length = 0;
  assert.equal((await send(`/chat-reports/${id(301)}/resolve`, { form: change({ resolution: "HANDLED", back: "/reports?kind=chat" }) })).status, 303);
  assert.equal((await send(`/chat-reports/${id(301)}/resolve`, { form: change({ resolution: "BANNED" }) })).status, 409);
  assert.deepEqual(calls, [["chat_report_resolve", id(301), "HANDLED", "because"]]);
  const one = await (await start({ chat_report_page: { pending: 0, items: [], next: null } })).send(`/reports?kind=chat&id=${id(301)}`);
  assert.match(one.body, /没有这条举报/);
});

it("shows a reported private message, opens the 10 before and after it only with a logged reason, and closes the report", async () => {
  const person = (n: number, displayName: string) => ({ actorId: id(n), ownerId: id(n + 1), displayName, status: "ACTIVE" });
  const dmReport = { id: id(401), createdAt: AT, reason: "HARASSMENT", details: NASTY, conversationId: id(402), messageId: id(403),
    message: { body: NASTY, share: { kind: "COMMENT" as const, postId: POST, commentId: COMMENT }, sentAt: AT },
    reporter: person(410, "Alice"), reported: person(420, "Mallory"), status: "SUBMITTED" as const, resolution: null, note: null,
    reviewedBy: null, reviewedAt: null };
  const { send, calls } = await start({ dm_report_page: { pending: 1, items: [dmReport], next: { at: AT, id: id(401) } },
    pending: { reports: 6, feedback: 0, chatReports: 2, dmReports: 1 },
    dm_report_window: { report: dmReport, items: [
      { id: id(404), senderId: id(410), body: "你好", share: null, sentAt: AT, reported: false },
      { id: id(403), senderId: id(420), body: NASTY, share: { kind: "POST", postId: POST, commentId: null }, sentAt: AT, reported: true },
      { id: id(405), senderId: id(499), body: null, share: null, sentAt: AT, reported: false }] } });
  const tab = await send("/reports?kind=dm");
  assert.deepEqual(calls, [["dm_report_page", "SUBMITTED", null, null, null]]);
  assert.match(tab.body, /社区举报\(3\)/); assert.match(tab.body, /聊天举报\(2\)/); assert.match(tab.body, /私信举报\(1\)/);
  assert.match(tab.body, new RegExp(`分享了评论 ${COMMENT}`), "a database before migration 0156 sends only the id"); assert.match(tab.body, /看前后各 10 条/); assert.match(tab.body, /下一页/);
  assert.ok(!tab.body.includes("<script>alert"));
  assert.match((await send("/reports")).body, /私信举报\(1\)/);
  assert.match((await send("/reports?kind=dm&status=REVIEWED")).body, /私信举报/);
  calls.length = 0;
  const window = await send(`/dm-reports/${id(401)}/window`, { form: { reason: " 看上下文 ", back: "/reports?kind=dm" } });
  assert.equal(window.status, 200);
  assert.match(window.body, /被举报的这条/); assert.match(window.body, /本次查看已记入日志,原因:看上下文/); assert.match(window.body, /分享了帖子/);
  assert.equal((await send(`/dm-reports/${id(401)}/window`, { form: { reason: " " } })).status, 409, "no reason, no read");
  assert.equal((await send(`/dm-reports/${id(401)}/resolve`, { form: change({ resolution: "NONE", back: "/reports?kind=dm" }) })).status, 303);
  assert.equal((await send(`/dm-reports/${id(401)}/resolve`, { form: change({ resolution: "BANNED" }) })).status, 409);
  assert.deepEqual(calls, [["dm_report_window", id(401), "看上下文"], ["dm_report_resolve", id(401), "NONE", "because"]]);
  const done = await (await start({ dm_report_page: { pending: 0, items: [{ ...dmReport, status: "REVIEWED", resolution: "HANDLED", note: "已封禁",
    reviewedBy: "admin_alice", reviewedAt: AT, message: { body: null, share: null, sentAt: AT } }], next: null } })).send(`/reports?kind=dm&id=${id(401)}`);
  assert.match(done.body, /处理结果:<b>已处理<\/b>/); assert.match(done.body, /全部私信举报/);
  // What was shared is judged like a post that is reported itself: its words, whose it is, its pictures, and a way to remove it.
  const shot = `${id(91)}/${id(92)}.jpg`;
  const shared = (share: object) => ({ dm_report_page: { pending: 1, items: [{ ...dmReport, message: { body: null, share: { kind: "POST", postId: POST, commentId: null, body: null, images: [], author: companion, ...share }, sentAt: AT } }], next: null } });
  const post = await start(shared({ state: "SHOWN", body: NASTY, images: [shot] }), undefined, undefined, { reviewer: { id: async () => id(93), picture: async () => ({ type: "image/jpeg", bytes: Buffer.alloc(1) }) } as never });
  const shown = (await post.send("/reports?kind=dm")).body;
  assert.match(shown, new RegExp(`分享了帖子,作者 <a href="/owners/${OWNER}">[^]*?\\(家机\\)[^]*?<blockquote>&lt;script&gt;[^]*?<img src="/pictures/file/${shot}"[^]*?action="/content/post/${POST}/remove"`));
  assert.ok(!/<b>Mallory<\/b><pre>/.test(shown), "no empty bubble");
  assert.match((await (await start(shared({ state: "SHOWN", body: "", images: [shot] }))).send("/reports?kind=dm")).body, /这条帖子有 1 张图片,看图要先设置审核账号/);
  for (const [state, words] of [["PRIVATE", "只有作者自己看得到,不显示正文"], ["CLOSED", "作者的账号已经注销,不显示正文"], ["GONE", "已经不在了"]] as const) {
    const without = (await (await start(shared({ state }))).send("/reports?kind=dm")).body;
    assert.ok(without.includes(`(${words})`) && !without.includes(`/content/post/${POST}/remove`), state);
  }
  const none = await (await start({ dm_report_page: { pending: 0, items: [], next: null } })).send("/reports?kind=dm");
  assert.match(none.body, /没有待处理的私信举报/);
  const noneDone = await (await start({ dm_report_page: { pending: 0, items: [], next: null } })).send("/reports?kind=dm&status=REVIEWED");
  assert.match(noneDone.body, /还没有处理过的私信举报/);
  const noneOne = await (await start({ dm_report_page: { pending: 0, items: [], next: null } })).send(`/reports?kind=dm&id=${id(401)}`);
  assert.match(noneOne.body, /没有这条举报/);
});

it("lists every crisis event without the Owner's words, with who dealt with it, and reads the chat only through the logged way", async () => {
  const event = (n: number, level: "HIGH" | "CONCERN", notified: boolean, companion: { id: string; displayName: string } | null) => ({
    id: id(n), createdAt: AT, level, category: level === "HIGH" ? "SUICIDE" : "HOPELESS", notified, chatId: CHAT, messageId: id(n + 1),
    owner: { id: OWNER, displayName: NASTY, status: "ACTIVE" }, companion, members: [{ companionId: COMPANION, displayName: "Mochi" }], before: n % 2 });
  const list = { items: [event(401, "HIGH", true, { id: COMPANION, displayName: "Mochi" }), event(402, "HIGH", false, null), { ...event(406, "CONCERN", false, null), messageId: null },
    { ...event(403, "CONCERN", false, null), handledAt: AT, handledBy: "admin_bob", handledNote: "打过电话,人没事" }, { ...event(405, "CONCERN", false, null), chatId: null, owner: { id: OWNER, displayName: "Bob", status: "DELETED" } }],
    next: { at: AT, id: id(404) } };
  const boss = await start({ crisis_page: list });
  const page = await boss.send("/crisis?all=1");
  assert.equal(page.status, 200);
  assert.deepEqual(boss.calls.filter(c => c[0] === "crisis_page"), [["crisis_page", null, null]]);
  assert.match(page.body, /危机提醒/); assert.match(page.body, /严重/); assert.match(page.body, /担心/);
  assert.match(page.body, /已在官方对话里给 TA 发了求助热线/); assert.match(page.body, /24 小时内已经发过求助热线/);
  assert.match(page.body, /没有收下,所以家机没有回复。没有发求助热线/, "a message the content rules refused");
  assert.match(page.body, /一对一:Mochi/); assert.match(page.body, /群聊:Mochi/); assert.match(page.body, /会话已被主人删除/);
  assert.match(page.body, new RegExp(`href="/chats/${CHAT}"`)); assert.match(page.body, /要填原因,记入日志/);
  assert.match(page.body, new RegExp(`action="/owners/${OWNER}/message"`));
  assert.match(page.body, /admin_bob 于 2026\/11\/23 08:00:00 标为已处理:打过电话,人没事/); assert.match(page.body, /还没处理<\/span>/);
  assert.ok(!page.body.includes("<script>alert"));
  await boss.send(`/crisis?all=1&at=${encodeURIComponent(AT)}&after=${id(404)}`);
  assert.deepEqual(boss.calls.filter(c => c[0] === "crisis_page").at(-1), ["crisis_page", AT, id(404)]);
  assert.match((await (await start({ crisis_page: { items: [], next: null } })).send("/crisis?all=1")).body, /还没有记录/);
});

it("puts people in danger before everything: who waits, for how long, one card and one 已处理 a person, and a red line on every page", async () => {
  const person = (n: number, change: object) => ({ id: id(n), createdAt: AT, level: "HIGH" as const, category: "SUICIDE", notified: true, chatId: CHAT, messageId: id(n + 1), owner: { id: OWNER, displayName: NASTY, status: "ACTIVE" },
    companion: { id: COMPANION, displayName: "Mochi" }, members: [], before: 2, waiting: 1, since: AT, seen: AT, ...change });
  const people: CrisisPeople = { items: [person(401, { waiting: 3, since: "2026-11-23T07:00:00Z" }), person(405, { level: "CONCERN", category: "HOPELESS" })], more: false };
  const limits = { creditsPerAction: 500, creditsPerDay: 2000, chatAccessHours: 24, updatedAt: AT };
  for (const supervisor of [true, false]) {
    const at = await start({ whoami: { login: "x", supervisor, creditsToday: 0, limits }, crisis_waiting: people,
      pending: { reports: 0, feedback: 0, chatReports: 0, dmReports: 0, crisis: 2, crisisSince: "2026-11-23T07:00:00Z", access: supervisor ? 4 : null, skills: supervisor ? 5 : null } });
    const page = await at.send("/crisis");
    assert.deepEqual([page.status, at.calls], [200, [["crisis_waiting"]]]);
    assert.match(page.body, /等了 5 小时<\/span>[^]*还没处理的一共 <b>3<\/b> 次/, "since the first one nobody dealt with");
    assert.equal(page.body.split("/handle\"").length - 1, 2, "one form a person");
    assert.match(page.body, new RegExp(`action="/crisis/${id(401)}/handle">[^]*?<input type="hidden" name="seen" value="${AT.replace("+", "\\+")}">[^]*?<button class="">已处理</button>`));
    assert.match(page.body, supervisor ? /要填原因,记入日志/ : /要先申请,主管批准后才能看/); assert.ok(!page.body.includes("<script>alert"));
    for (const path of ["/crisis", "/reports", "/feedback", "/owners"]) {
      assert.match((await at.send(path)).body, /<div class="alerts" role="alert"><p class="err"><b>有 2 位用户说了想死、自杀或自残这样的话,还没有人处理,最早的已经等了 5 小时。<\/b><a href="\/crisis">/, path);
    }
    assert.match(page.body, /危机提醒<span class="badge" aria-label="2 条待处理">2</);
    assert.equal(/私聊申请<span class="badge" aria-label="4 条待处理">4</.test(page.body), supervisor);
    assert.equal(/模板与技能<span class="badge" aria-label="5 条待处理">5</.test(page.body), supervisor, "handed in or reported skills");
    at.calls.length = 0;
    const handled = await at.send(`/crisis/${id(401)}/handle`, { form: change({ back: "/crisis", seen: AT, reason: " 打过电话,人没事 " }) });
    assert.deepEqual([handled.status, handled.headers.location, at.calls], [303, "/crisis?ok=1", [["crisis_handle", id(401), AT, "打过电话,人没事"]]]);
    for (const form of [change({ seen: "" }), change({ seen: "soon" }), { confirm: "yes", seen: AT }]) assert.equal((await at.send(`/crisis/${id(401)}/handle`, { form })).status, 409);
    assert.equal(at.calls.length, 1, "not without words, nor without knowing what was on the page");
  }
  const quiet = await start({ crisis_waiting: nobody });
  const none = (await quiet.send("/crisis")).body;
  assert.match(none, /没有等着处理的/); assert.ok(!/role="alert"|<!--pending|<!--danger/.test(none));
  assert.match((await (await start({ crisis_waiting: { ...people, more: true } })).send("/crisis")).body, /不止这 100 个人/);
});

it("keeps the pages within reach when the counts cannot be read, says so, and counts nothing for a file", async () => {
  const away = new AdminUnavailable("数据库太忙", { cause: new Error("statement timeout") });
  const blind = await start({ pending: away, pictures_pending: away, crisis_waiting: nobody, dm_report_page: { pending: 0, items: [], next: null } });
  for (const path of ["/reports", "/reports?kind=dm", "/feedback", "/crisis"]) {
    const page = await blind.send(path);
    assert.equal(page.status, 200, path);
    assert.match(page.body, /role="alert"><p class="err">没能读到有多少人在等\(危机提醒、客服对话、举报\)/, "silence would look like a quiet day");
  }
  assert.ok(blind.errors.length >= 4);
  const pictures = await start({ pictures_pending: away });
  const body = (await pictures.send("/reports")).body;
  assert.match(body, /<div class="alerts" role="alert"><p class="near">没能读到还有几张新图片没看/); assert.ok(!body.includes("没能读到有多少人在等"));
  // The page itself gets no answer: said in words, with a way to try the same page again.
  const stuck = await start({}, away);
  const page = await stuck.send("/reports?status=REVIEWED");
  assert.deepEqual([page.status, page.headers["cache-control"]], [503, "no-store"]);
  assert.match(page.body, /数据库太忙[^]*<a href="\/reports\?status=REVIEWED">返回<\/a>/);
  assert.equal(stuck.errors.length, 1, "the console's log says why");
  const costs: Costs = { month: "2026-11", from: "2026-11-01", to: "2026-11-30", totals: { modelCents: 0, hearCents: 0, speakPoints: 0, speakOverCents: 0, fixedCents: 0 },
    prices: { planPoints: 1, speakCentsPerMillion: 1, hearCentsPerHour: 1, updatedAt: AT }, fixed: [], days: [], models: { from: "", to: "", totals: [], byDay: [], byCompanion: [] } };
  const files = await start({ costs, picture_open: { path: `avatar/${id(94)}.png` }, report_image_open: { path: `${id(91)}/${id(92)}.jpg` } }, undefined, undefined,
    { reviewer: { id: async () => id(93), picture: async () => ({ type: "image/png", bytes: Buffer.alloc(1) }) } as never });
  for (const path of ["/costs/export.xlsx", `/pictures/file/avatar/${id(94)}.png`, `/reports/${REPORT}/images/1`]) assert.equal((await files.send(path)).status, 200, path);
  assert.deepEqual(files.badges, []);
});

it("shows an Owner's credits and what was really booked, their conversation with the team, and their older posts", async () => {
  const wallet: OwnerWallet = { enabled: false, wallet: { freeCredits: 0, paidCredits: 1200, owedCredits: 0, state: "FROZEN" }, entries: [
    { at: AT, kind: "ADJUST", purpose: null, free: -300, paid: 0, owed: 0, note: NASTY, operator: "support_amy" }, { at: AT, kind: "HOLD", purpose: "CHAT", free: -5, paid: 0, owed: 0, note: null, operator: null }, { at: AT, kind: "USE", purpose: "VOICE", free: -7, paid: 0, owed: 0, note: null, operator: null }] };
  const limits = { creditsPerAction: 500, creditsPerDay: 2000, chatAccessHours: 24, updatedAt: AT };
  const amy = await start({ whoami: { login: "support_amy", supervisor: false, creditsToday: 0, limits }, owner_wallet: wallet, wallet_adjust: { freeCredits: 0, paidCredits: 1200, credits: -300 },
    owner_detail: { ...fixtures.owner_detail!, supportId: id(91), postsNext: { at: AT, id: POST }, commentsNext: null, posts: [{ ...fixtures.owner_detail!.posts[0]!, body: "", images: 3 }] },
    owner_content: { items: fixtures.owner_detail!.posts, next: { at: AT, id: id(42) } } });
  const page = (await amy.send(`/owners/${OWNER}`)).body;
  assert.match(page, /赠送 <b>0<\/b> · 购买 <b>1,200<\/b> <span class="tag bad">已冻结/); assert.match(page, /积分钱包现在关着/);
  assert.match(page, /后台调整<\/td><td class="num">-300<\/td><td class="num"><\/td>\s*<td>&lt;script&gt;[^]*support_amy/); assert.match(page, /调用前预扣 · 聊天<\/td><td class="num">-5/); assert.match(page, /用掉 · 语音<\/td><td class="num">-7/);
  assert.match(page, new RegExp(`<a href="/feedback\\?open=${id(91)}">看 TA 和我们的对话`));
  assert.match(page, /<span class="tag">3 张图片<\/span><\/div>\s*\s*<details/, "a post of pictures only is no empty box");
  assert.match(page, new RegExp(`href="/owners/${OWNER}/posts\\?at=[^"]+&after=${POST}">更早的`)); assert.ok(!page.includes(`/owners/${OWNER}/comments`));
  const taken = await amy.send("/models/credit", { form: change({ owner: OWNER, credits: "-500", request: id(77), back: `/owners/${OWNER}` }) });
  assert.equal(taken.headers.location, `/owners/${OWNER}?asked=-500&did=-300&ok=1`);
  assert.match((await amy.send(taken.headers.location as string)).body, /实际扣了 300 积分\(你填的是 -500,赠送积分只剩这么多\)/);
  assert.match((await amy.send(`/owners/${OWNER}?asked=-500&did=0`)).body, /没有扣:TA 已经没有赠送积分了/);
  assert.match((await amy.send(`/owners/${OWNER}?asked=300&did=300`)).body, /实际加了 300 积分。/);
  assert.ok(!(await amy.send(`/owners/${OWNER}?asked=x&did=300`)).body.includes("实际"));
  amy.calls.length = 0;
  const older = (await amy.send(`/owners/${OWNER}/posts?at=${encodeURIComponent(AT)}&after=${POST}`)).body;
  await amy.send(`/owners/${OWNER}/comments`);
  assert.deepEqual(amy.calls, [["owner_content", OWNER, "POST", AT, POST], ["owner_content", OWNER, "COMMENT", null, null]]);
  assert.match(older, new RegExp(`action="/content/post/${id(41)}/restore">[^]*name="back" value="/owners/${OWNER}/posts"`)); assert.match(older, /更早的/);
  assert.ok(!page.includes("欠"), "nothing is owed, as for nearly everybody");
  const owing = (await (await start({ owner_wallet: { ...wallet, wallet: { ...wallet.wallet!, owedCredits: 900 }, entries: [{ at: AT, kind: "REFUND", purpose: null, free: 0, paid: -100, owed: 900, note: null, operator: null }] } })).send(`/owners/${OWNER}`)).body;
  assert.match(owing, /购买 <b>1,200<\/b> · 欠 <b>900<\/b>/); assert.match(owing, /退款<\/td><td class="num"><\/td><td class="num">-100<\/td><td class="num">\+900<\/td>/);
  assert.match((await (await start()).send(`/owners/${OWNER}`)).body, /还没有钱包/, "a database before migration 0156");
});

it("offers for a reported account to take down the picture, or clear the name and introduction, instead of closing it", async () => {
  const face = `avatar/${id(94)}.png`, evidence = { id: id(11), kind: "HUMAN", displayName: NASTY, handle: "human_1", bio: "加微信", avatar: `upload:${id(94)}.png` };
  const reviewer = { id: async () => id(93), picture: async () => ({ type: "image/png", bytes: Buffer.alloc(1) }) };
  const account = report({ targetType: "ACTOR", targetId: id(11), target: human, evidence, live: null });
  const { send, calls } = await start({ report_page: { pending: 1, items: [account] } }, undefined, undefined, { reviewer: reviewer as never });
  const page = (await send("/reports")).body;
  assert.match(page, new RegExp(`<img src="/pictures/file/${face}"`)); assert.match(page, /名字:&lt;script&gt;[^]*用户名:@human_1\n简介:加微信/);
  assert.match(page, new RegExp(`action="/pictures/remove">[^]*?name="name" value="${face}"`)); assert.match(page, new RegExp(`action="/actors/${id(11)}/clear"`));
  calls.length = 0;
  assert.equal((await send(`/actors/${id(11)}/clear`, { form: change({ back: "/reports" }) })).status, 303);
  assert.equal((await send(`/actors/${id(11)}/clear`, { form: change({ confirm: "" }) })).status, 409);
  assert.deepEqual(calls, [["profile_clear", id(11), "because"]]);
  const plain = (await (await start({ report_page: { pending: 1, items: [account, report({ targetType: "ACTOR", target: companion, evidence: { ...evidence, avatar: "preset:cat" }, live: null })] } })).send("/reports")).body;
  assert.ok(!plain.includes("<img"), "no picture without the reviewer sign-in");
  assert.equal(plain.split("/clear\"").length - 1, 1, "a Companion's account is stopped, not cleared");
  // A post that was removed from its report can be given back there, by a 客服 too, who has no log.
  const removed = report({ status: "REVIEWED", resolution: "REMOVED", note: "误会", reviewedBy: "support_amy", reviewedAt: AT, live: false });
  assert.match((await (await start({ report_page: { pending: 0, items: [removed] } })).send("/reports?status=REVIEWED")).body, new RegExp(`action="/content/post/${POST}/restore"`));
  assert.ok(!(await (await start({ report_page: { pending: 0, items: [{ ...removed, live: true }, { ...removed, resolution: "NONE" }] } })).send("/reports?status=REVIEWED")).body.includes("/restore"));
});

it("says of each model how much of its input the company read from its cache, of the calls that said so", async () => {
  const model = (day: string, name: string, more: object) => ({ day, provider: "deepseek", model: name, currency: "USD", calls: 2, failed: 0, inputTokens: 10_000, outputTokens: 10, costMinor: 1, ...more });
  const costs: Costs = { month: "2026-11", from: "2026-11-01", to: "2026-11-30", totals: { modelCents: 3, hearCents: 0, speakPoints: 0, speakOverCents: 0, fixedCents: 0 },
    prices: { planPoints: 0, speakCentsPerMillion: 0, hearCentsPerHour: 0, updatedAt: AT }, fixed: [], days: [], models: { from: "", to: "", totals: [], byCompanion: [], byDay: [
      model("2026-11-23", "flash", { cachedTokens: 6_000, cacheKnownTokens: 8_000 }), model("2026-11-22", "flash", { cachedTokens: 3_000, cacheKnownTokens: 4_000 }), model("2026-11-22", "old", {})] } };
  const { body } = await (await start({ costs })).send("/costs?month=2026-11");
  assert.match(body, /<b>flash<\/b>[^]*?输入 20k token · 输出 20 token<\/div>\s*<div class="muted">输入里 75% 命中厂商的缓存/);
  assert.equal(body.split("命中厂商的缓存").length, 2, "nothing about a model whose calls did not say");
  assert.deepEqual(ledgerSheets([costs]).find(s => s.name === "模型")!.rows.map(row => row.slice(-2)), [["命中缓存的输入 token", "缓存命中率(%)"], [null, null], [3_000, 75], [6_000, 75]]);
});

it("books what speech cost beyond the plan on the days it was spent, in the chart and in the sheet", () => {
  const day = (d: string, speakPoints: number, hearCents = 0) => ({ day: d, modelCents: 0, modelCalls: 0, hearSeconds: 0, hears: 0, hearCents, speakPoints, speaks: 1 });
  // Newest first, as the database sends them: 60,000 within the plan, then 60,000 of which 20,000 are over it, then all.
  const costs: Costs = { month: "2026-11", from: "2026-11-01", to: "2026-11-30", totals: { modelCents: 0, hearCents: 15, speakPoints: 300_000, speakOverCents: 2000, fixedCents: 0 },
    prices: { planPoints: 100_000, speakCentsPerMillion: 10_000, hearCentsPerHour: 38, updatedAt: AT }, fixed: [],
    days: [day("2026-11-05", 180_000), day("2026-11-03", 60_000, 15), day("2026-11-01", 60_000)], models: { from: "", to: "", totals: [], byDay: [], byCompanion: [] } };
  const minimax = vendorsOf(costs).find(v => v.key === "minimax")!;
  assert.deepEqual([...minimax.perDay].sort(), [["2026-11-03", 215], ["2026-11-05", 1800]]);
  assert.equal([...minimax.perDay.values()].reduce((a, b) => a + b, 0), minimax.usageCents, "the days add up to the month");
  const days = ledgerSheets([costs]).find(s => s.name === "每天")!.rows;
  assert.deepEqual(days.map(row => row.slice(-2)), [["文字转语音超出包月(美元)", "当天合计(美元)"], [0, 0], [2, 2.15], [18, 18]]);
});

it("shows 主管 and 客服 what went wrong in the app and on the server, by error and never by person", async () => {
  const error = (n: number, change: object) => ({ id: String(n).repeat(64), message: NASTY, stack: null, osVersion: null, reports: 5, fatal: 0, people: 2, firstAt: AT, lastAt: AT,
    versions: [], platforms: ["IOS"], screens: [], ...change });
  const data = { reports: 1234, people: 7, kinds: 140, items: [
    error(1, { fatal: 3, stack: NASTY, osVersion: "iOS 19.1", versions: ["1.2.0", "1.3.0"], platforms: ["ANDROID", "IOS"], screens: ["chat"] }),
    error(2, { fatal: 5 }), error(3, {})],
  faults: [{ source: "API", what: "GET /v0/chats 503 SERVICE_UNAVAILABLE", times: 12, firstDay: "2026-12-01", lastAt: AT },
    { source: "BACKGROUND", what: NASTY, times: 1, firstDay: "2026-12-02", lastAt: AT }] };
  const limits = { creditsPerAction: 500, creditsPerDay: 2000, chatAccessHours: 24, updatedAt: AT };
  const amy = await start({ whoami: { login: "support_amy", supervisor: false, creditsToday: 0, limits }, app_errors: data });
  const page = await amy.send("/app-errors");
  assert.equal(page.status, 200, "a 客服 sees it too");
  assert.deepEqual(amy.calls.filter(c => c[0] === "app_errors"), [["app_errors"]]);
  assert.match(page.body, /内存不够[^<]*报不上来/, "an empty page is no proof that nothing crashed");
  assert.match(page.body, /href="\/app-errors" class="on"/); assert.match(page.body, /1,234/); assert.match(page.body, /只列出前 3 个/);
  assert.match(page.body, /2 人/); assert.match(page.body, /共 5 次,其中 3 次崩溃/); assert.match(page.body, /1\.2\.0、1\.3\.0/); assert.match(page.body, /最近一次是 iOS 19\.1/);
  assert.match(page.body, /页面:chat/); assert.match(page.body, /版本:没有报/);
  assert.match(page.body, /接口<\/td><td>GET \/v0\/chats 503 SERVICE_UNAVAILABLE<\/td><td class="num">12/); assert.match(page.body, /后台任务/);
  assert.ok(!page.body.includes("<script>alert"));
  const none = await (await start({ app_errors: { reports: 0, people: 0, kinds: 0, items: [], faults: [] } })).send("/app-errors");
  assert.match(none.body, /没有记录/); assert.match(none.body, /最近 30 天没有/);
});

it("shows what the content rules found by day, rule and place, without words or people, and the public posts among it", async () => {
  const day = (day: string, category: string, surface: string, outcome: string, hits: number) => ({ day, category, surface, outcome, hits });
  const found = { days: [day("2026-12-23", "ILLEGAL", "CHAT", "REFUSED", 2), day("2026-12-23", "MINOR_SEXUAL", "REPLY", "REPLACED", 1), day("2026-12-22", "SEXUAL_EXPLICIT", "DM", "COUNTED", 40)],
    items: [{ kind: "POST", id: POST, body: NASTY, source: "AI_AUTONOMOUS", createdAt: AT, category: "SEXUAL_EXPLICIT", author: companion },
      { kind: "COMMENT", id: COMMENT, body: "一条评论", source: "HUMAN_MANUAL", createdAt: AT, category: "SEXUAL_EXPLICIT", author: human }] };
  const limits = { creditsPerAction: 500, creditsPerDay: 2000, chatAccessHours: 24, updatedAt: AT };
  for (const supervisor of [true, false]) {
    const { send, calls } = await start({ whoami: { login: "x", supervisor, creditsToday: 0, limits }, content_safety: found });
    const page = await send("/content");
    assert.equal(page.status, 200);
    assert.deepEqual(calls, [["content_safety"]]);
    for (const words of [/涉未成年人的性内容/, /违法内容/, /露骨的性内容/, /主人打字/, /家机的回复/, /真人私信/, /没有收下/, /换成了别的话/, /只记数,没有拦/]) assert.match(page.body, words);
    assert.equal(page.body.match(/<td>2026-12-23<\/td>/g)?.length, 1, "a day is written once");
    assert.match(page.body, new RegExp(`action="/content/post/${POST}/remove"`)); assert.match(page.body, new RegExp(`action="/content/comment/${COMMENT}/remove"`));
    assert.ok(!page.body.includes("<script>alert"));
    assert.equal((await send(`/content/post/${POST}/remove`, { form: change({ back: "/content" }) })).headers.location, "/content?ok=1");
  }
  assert.match((await (await start({ content_safety: { days: [], items: [] } })).send("/content")).body, /最近 30 天没有记录/);
});

it("shows the public pictures nobody has looked at, counts them in the sidebar, and passes, takes down and puts back one", async () => {
  const shot = `${id(91)}/${id(92)}.jpg`, face = `avatar/${id(94)}.png`;
  const waiting = { items: [{ name: shot, postId: POST, at: AT, body: NASTY, author: companion }, { name: face, postId: null, at: AT, body: null, author: human }], next: { at: AT, name: face } };
  const reviewer = { id: async () => id(93), picture: async (path: string) => ({ type: "image/png", bytes: Buffer.from(`png:${path}`) }) };
  const { send, calls } = await start({ picture_page: waiting, picture_open: { path: face }, pictures_pending: 100 }, undefined, undefined, { reviewer: reviewer as never });
  const page = (await send("/pictures")).body;
  assert.deepEqual(calls, [["picture_page", false, null, null, false]]);
  assert.match(page, new RegExp(`<img src="/pictures/file/${shot}"`)); assert.match(page, new RegExp(`<img src="/pictures/file/${face}"`));
  assert.match(page, /没问题/); assert.match(page, /下架/); assert.match(page, /头像/); assert.match(page, /更早的/); assert.ok(!page.includes("<script>alert"));
  assert.match(page, /aria-label="100 条待处理">99</);
  // The whole page in one click, with the names that were on it.
  assert.match(page, new RegExp(`action="/pictures/fine/page">[^]*?<input type="hidden" name="names" value="${shot}\n${face}">\\s*<button class="">这一页 2 张都看过,没问题</button>`));
  calls.length = 0;
  assert.equal((await send("/pictures/fine/page", { form: change({ back: "/pictures", names: `${shot}\r\n${face}\r\n${shot}` }) })).headers.location, "/pictures?ok=1");
  assert.deepEqual(calls, [["pictures_fine", [shot, face], "because"]]);
  for (const names of ["", `${shot}\n../etc`, Array.from({ length: 25 }, (_, i) => `avatar/${id(500 + i)}.png`).join("\n")]) {
    assert.equal((await send("/pictures/fine/page", { form: change({ names }) })).status, 409, names.slice(0, 60));
  }
  assert.equal(calls.length, 1);
  calls.length = 0;
  await send(`/pictures?at=${encodeURIComponent(AT)}&after=${encodeURIComponent(face)}`);
  await send("/pictures?at=x&after=../etc");
  const picture = await send(`/pictures/file/${face}`);
  assert.deepEqual([picture.status, picture.headers["content-type"], picture.raw.toString()], [200, "image/png", `png:${face}`]);
  assert.equal(picture.headers["cache-control"], "private, max-age=600", "24 pictures are not loaded again after every click");
  assert.deepEqual(calls, [["picture_page", false, AT, face, false], ["picture_page", false, null, null, false], ["picture_open", face, id(93)]]);
  assert.equal((await send("/pictures/file/chat/x.jpg")).status, 404);
  calls.length = 0;
  assert.equal((await send("/pictures/fine", { form: change({ back: "/pictures", name: shot }) })).headers.location, "/pictures?ok=1");
  await send("/pictures/remove", { form: change({ back: "/pictures", name: face }) });
  await send("/pictures/restore", { form: change({ back: "/pictures?status=REMOVED", name: face }) });
  assert.deepEqual(calls, [["picture_review", shot, true, "because"], ["picture_review", face, false, "because"], ["picture_restore", face, "because"]]);
  assert.equal((await send("/pictures/remove", { form: change({ name: `chat/${id(94)}.png` }) })).status, 409, "a chat picture is never one of these");

  const removed = await start({ picture_page: { items: [{ name: face, postId: null, at: AT, owner: { id: OWNER, displayName: "Alice" }, removedBy: "admin_bob" }], next: null } });
  const list = (await removed.send("/pictures?status=REMOVED")).body;
  assert.deepEqual(removed.calls, [["picture_page", true, null, null, false]]);
  assert.match(list, /admin_bob 于/); assert.match(list, /恢复/); assert.match(list, /看图要先设置审核账号/); assert.ok(!list.includes("<img"));
  assert.equal((await removed.send(`/pictures/file/${face}`)).status, 404, "no picture without the reviewer sign-in");
  assert.match((await (await start({ picture_page: { items: [], next: null } })).send("/pictures")).body, /都看过了/);
  assert.ok(!/action="\/pictures\/fine/.test((await (await start({ picture_page: waiting })).send("/pictures")).body), "nobody passes a picture they cannot see");
  // The ones that were passed: one passed too early can still be taken down.
  const passed = await start({ picture_page: { items: [{ name: shot, postId: POST, at: AT, body: null, author: human, passedBy: "admin_bob" }], next: { at: AT, name: shot } } }, undefined, undefined, { reviewer: reviewer as never });
  const fine = (await passed.send("/pictures?status=FINE")).body;
  assert.deepEqual(passed.calls, [["picture_page", false, null, null, true]]);
  assert.match(fine, /admin_bob 于 [^<]* 看过/); assert.match(fine, /action="\/pictures\/remove"/); assert.ok(!fine.includes('action="/pictures/fine'));
  assert.match(fine, /href="\/pictures\?status=FINE&amp;at=[^"]+">更早的/);
});

it("puts where the log ended into every form of a page with settings, and changes nothing for a form without it", async () => {
  const costs: Costs = { month: "2026-11", from: "2026-11-01", to: "2026-11-30", totals: { modelCents: 0, hearCents: 0, speakPoints: 0, speakOverCents: 0, fixedCents: 0 },
    prices: { planPoints: 1, speakCentsPerMillion: 1, hearCentsPerHour: 1, updatedAt: AT }, fixed: [], days: [], models: fixtures.spend };
  const { send, calls, changes } = await start({ whoami: CHIEF, costs, features: [], tool_servers: [], chat_access_list: { items: [] },
    kit: { templates: [], skills: [], shared: [], ownSkills: 0 }, prompts: {} });
  for (const path of ["/models", "/costs", "/costs/settings", "/prompts", "/kit", "/covenant", "/badges", "/access", "/data", `/owners/${OWNER}`]) {
    const forms = (await send(path)).body.match(/<form [^>]*method="post"[^]*?<\/form>/g) ?? [];
    assert.ok(forms.length > 0, path);
    for (const form of forms) assert.equal(form.split(`<input type="hidden" name="logSeen" value="${SEEN}">`).length - 1, 1, form);
  }
  assert.ok(!(await send("/reports")).body.includes("logSeen"), "not where nothing is set");
  const { logSeen: _, ...old } = change({ key: "PUSH", enabled: "on" });
  calls.length = 0;
  for (const form of [old, { ...old, logSeen: "" }, { ...old, logSeen: "41; drop" }]) {
    const refused = await send("/models/feature", { form });
    assert.deepEqual([refused.status, /表单过期了,请刷新页面再提交/.test(refused.body)], [409, true]);
  }
  assert.deepEqual([calls, changes], [[], []]);
});

it("names each setting as the log does, so a change of the same one is found", async () => {
  const kit = { title: "题", summary: "介绍", position: "1", enabled: "on" }, some = id(83);
  for (const [path, fields, setting, fn] of [
    ["/access/limits", { perAction: "1", perDay: "2", hours: "3" }, { type: "SUPPORT_LIMITS", id: "support" }, "support_limits_set"],
    ["/badges", { id: "spring", title: "春", description: "春天", metric: "MANUAL", threshold: "1", position: "1" }, { type: "BADGE", id: "spring" }, "badge_set"],
    ["/data/access", { login: "support_amy", level: "VIEW" }, { type: "DATA_ACCESS", id: "support_amy" }, "data_access_set"],
    ["/data/keep-days", { days: "30" }, { type: "CLOSED_ACCOUNTS", id: "keep_days" }, "closed_account_days_set"],
    ["/covenant", { body: "约定" }, { type: "COVENANT" }, "covenant_publish"],
    ["/models/switch", { target: "MODEL:claude/claude-big", enabled: "off" }, { type: "MODEL", id: "claude/claude-big" }, "model_switch_set"],
    ["/models/feature", { key: "PUSH", enabled: "on" }, { type: "FEATURE", id: "PUSH" }, "feature_set"],
    ["/costs/cap", { enabled: "on", dollars: "20" }, { type: "SPEND_CAP", id: "daily" }, "spend_cap_set"],
    ["/models/wallet", { enabled: "off", welcome: "1000", rate: "10", floor: "200" }, { type: "WALLET_POLICY", id: "policy" }, "wallet_policy_set"],
    ["/models/welcome", { enabled: "off" }, { type: "WALLET_POLICY", id: "policy" }, "wallet_policy_set"],
    ["/costs/fixed", { item: " Fly ", dollars: "5" }, { type: "FIXED_COST", id: "Fly" }, "fixed_cost_set"],
    ["/costs/prices", { points: "1", speak: "1", hear: "1" }, { type: "VOICE_PRICES", id: "prices" }, "voice_prices_set"],
    ["/prompts/set", { key: "CHAT_STYLE", restore: "yes" }, { type: "PROMPT", id: "CHAT_STYLE" }, "prompt_set"],
    ["/kit/template", { ...kit, id: some, name: "阿橙", description: "爱聊天" }, { type: "TEMPLATE", id: some }, "template_set"],
    ["/kit/skill", { ...kit, id: some, body: "好好说话。" }, { type: "SKILL", id: some }, "skill_set"],
    ["/kit/skill", { ...kit, body: "新的，没有编号。" }, { type: "SKILL", id: "" }, "skill_set"],
    ["/kit/tool", { ...kit, id: some, key: "luckin", url: "https://tools.example/mcp", tokenHelp: "h" }, { type: "TOOL_SERVER", id: some }, "tool_server_set"],
    ["/kit/template/delete", { id: some }, { type: "TEMPLATE", id: some }, "template_delete"],
    ["/kit/skill/delete", { id: some }, { type: "SKILL", id: some }, "skill_delete"],
    ["/models/quota", { calls: "200", dollars: "1" }, { type: "CHAT_QUOTA", id: "daily" }, "chat_quota_set"],
    ["/models/owner-quota", { calls: "600", dollars: "2" }, { type: "CHAT_QUOTA", id: "owner" }, "owner_quota_set"],
    ["/models/away", { days: "14" }, { type: "CHAT_QUOTA", id: "away" }, "away_days_set"],
    ["/kit/shared", { id: some, decision: "APPROVE" }, { type: "SKILL", id: some }, "shared_skill_review"],
    [`/owners/${OWNER}/birth-date`, { birthDate: "1995-05-05" }, { type: "OWNER", id: OWNER, action: "SET_BIRTH_DATE" }, "owner_birth_date_set"],
  ] as const) {
    const { send, changes } = await start({ whoami: CHIEF });
    const sent = await send(path, { form: change(fields) });
    assert.equal(sent.status, 303, `${path}: ${/class="err">([^<]*)/.exec(sent.body)?.[1]}`);
    assert.deepEqual(changes, [[setting, SEEN, fn]], path);
  }
});

it("runs a setting sent twice by a double click once, and gives back what was typed when it is refused", async () => {
  const twice = await start();
  const form = change({ key: "PUSH", enabled: "on", back: "/models" });
  const answers = await Promise.all([twice.send("/models/feature", { form }), twice.send("/models/feature", { form })]);
  assert.deepEqual([answers.map(a => a.headers.location), twice.changes.length], [["/models?ok=1", "/models?ok=1"], 1]);
  await twice.send("/models/feature", { form: { ...form, enabled: "off" } });
  assert.equal(twice.changes.length, 2, "another form is another change");
  await twice.send("/models/feature", { form });
  assert.equal(twice.changes.length, 3, "and back again is a third one, however quick");
  // Not only settings: closing or handling something with a double click is not refused for having just been done.
  twice.calls.length = 0;
  const close = change({ resolution: "NONE", back: "/reports" });
  assert.deepEqual((await Promise.all([twice.send(`/reports/${REPORT}/resolve`, { form: close }), twice.send(`/reports/${REPORT}/resolve`, { form: close })])).map(a => a.status), [303, 303]);
  assert.equal(twice.calls.filter(c => c[0] === "report_resolve").length, 1);
  // A read is done and logged each time, and an old answer is never given for a new attempt.
  const again = await start({ whoami: CHIEF });
  const read = change({ back: "/data" });
  for (let i = 0; i < 2; i += 1) assert.equal((await again.send(`/data/companions/${id(301)}/read`, { form: read })).status, 200);
  assert.equal(again.calls.filter(c => c[0] === "deleted_companion_read").length, 2);
  const clock = Date.now;
  try {
    await again.send("/models/feature", { form });
    Date.now = () => clock() + 3001;
    await again.send("/models/feature", { form });
  } finally { Date.now = clock; }
  assert.equal(again.changes.length, 2, "three seconds later it is another attempt");
  // The database takes long, and the operator presses again: the message still goes out once. What failed is tried again at once.
  let calls = 0, answer = (_: unknown) => {};
  const slow = await start({}, undefined, undefined, { tailnet: { hostname: HOST, operators: new Map([[LOGIN, { change: async () => undefined, call: async (fn: AdminFunction) => {
    if (fn === "whoami") return { login: "x", supervisor: true, creditsToday: 0, limits: { creditsPerAction: 0, creditsPerDay: 0, chatAccessHours: 1, updatedAt: AT } };
    calls += 1;
    if (calls === 2) throw new AdminUnavailable("数据库太忙");
    return new Promise<unknown>(resolve => { answer = resolve; });
  } } as AdminDb]]) } });
  const hello = change({ body: "我们看到你的消息了", back: `/owners/${OWNER}` });
  try {
    const first = slow.send(`/owners/${OWNER}/message`, { form: hello });
    while (calls === 0) await new Promise(resolve => setTimeout(resolve, 5));
    Date.now = () => clock() + 8000;
    const second = slow.send(`/owners/${OWNER}/message`, { form: hello });
    await new Promise(resolve => setTimeout(resolve, 100));
    answer(id(91));
    assert.deepEqual([(await first).status, (await second).status, calls], [303, 303, 1]);
  } finally { Date.now = clock; }
  const other = change({ body: "另一句", back: `/owners/${OWNER}` });
  assert.equal((await slow.send(`/owners/${OWNER}/message`, { form: other })).status, 503);
  const retried = slow.send(`/owners/${OWNER}/message`, { form: other });
  while (calls < 3) await new Promise(resolve => setTimeout(resolve, 5));
  answer(id(91));
  assert.equal((await retried).status, 303);

  const late = await start({}, new AdminRefusal("你打开这一页之后,admin_bob 改过同一项设置,所以你的这次没有保存。"));
  const refused = await late.send("/covenant", { form: change({ body: `写了很久的约定${NASTY}`, back: "/covenant" }) });
  assert.equal(refused.status, 409);
  assert.match(refused.body, /admin_bob 改过同一项设置[^]*<a href="\/covenant">返回<\/a>[^]*你刚才写的在这里[^]*<textarea readonly rows="8">写了很久的约定&lt;script&gt;/);
  const plain = await late.send("/models/feature", { form });
  assert.ok(!plain.body.includes("你刚才写的"), "nothing to give back");
});

it("changes a setting in one transaction with the check before it, and leaves no transaction open", async () => {
  const run = async (failAt: string | null, failure: unknown, rollbackFails = false) => {
    const queries: [string, unknown[] | undefined][] = [], released: unknown[] = [];
    let listening = 0;
    const client = { on: () => { listening += 1; }, off: () => { listening -= 1; }, query: async (text: string, values?: unknown[]) => {
      assert.equal(listening, 1, "a connection that drops ends the console when nobody listens");
      queries.push([text, values]);
      if (failAt !== null && text.includes(failAt)) throw failure;
      if (rollbackFails && text === "rollback") throw new Error("gone");
      return { rows: [] };
    }, release: (broken?: unknown) => { released.push(broken); } };
    const db = new PgAdminDb({ connect: async () => client } as unknown as pg.Pool);
    const error = await db.change({ type: "FEATURE", id: "PUSH" }, "41", "feature_set", "PUSH", true, "why").then(() => null, (e: unknown) => e);
    return { queries, released, error };
  };
  const fine = await run(null, null);
  assert.deepEqual([fine.queries.map(q => q[0]), fine.released, fine.error], [[
    "begin; set local statement_timeout = '10s'; set local idle_in_transaction_session_timeout = '10s'",
    "select companion_admin.setting_begin($1, $2, $3, $4)", "select companion_admin.feature_set($1, $2, $3) as r", "commit"], [false], null]);
  assert.deepEqual([fine.queries[1]![1], fine.queries[2]![1]], [["41", "FEATURE", "PUSH", null], ["PUSH", true, "why"]]);

  const late = await run("setting_begin", Object.assign(new Error("setting changed by admin_bob"), { code: "55000" }));
  assert.deepEqual(late.queries.map(q => q[0]).slice(1), ["select companion_admin.setting_begin($1, $2, $3, $4)", "rollback"], "nothing is changed");
  assert.ok(late.error instanceof AdminRefusal && /^你打开这一页之后,admin_bob 改过同一项设置,所以你的这次没有保存。/.test(late.error.message));
  assert.deepEqual(late.released, [false]);

  const broken = await run("feature_set", new Error("connection lost"), true);
  assert.deepEqual([(broken.error as Error).message, broken.released], ["connection lost", [true]], "a connection that cannot roll back is thrown away");
  const silent = await run("feature_set", new Error("Query read timeout"));
  assert.ok(silent.error instanceof AdminUnavailable);
  assert.deepEqual([silent.queries.at(-1)![0], silent.released], ["select companion_admin.feature_set($1, $2, $3) as r", [true]], "a rollback would wait behind it as long again");
  // Every other call has a limit too: a page that asks too much is stopped by the database.
  const calls: string[] = [];
  const page = new PgAdminDb({ connect: async () => ({ on: () => undefined, off: () => undefined, release: () => undefined,
    query: async (text: string) => { calls.push(text); return { rows: [{ r: 7 }] }; } }) } as unknown as pg.Pool);
  assert.equal(await page.call("retention"), 7);
  assert.deepEqual(calls, ["begin; set local statement_timeout = '20s'; set local idle_in_transaction_session_timeout = '20s'", "select companion_admin.retention() as r", "commit"]);
  await page.call("pictures_pending");
  assert.match(calls[3]!, /statement_timeout = '5s'/, "what is shown beside every page does not hold it up");
  const down = new PgAdminDb({ connect: async () => { throw new Error("no database"); } } as unknown as pg.Pool);
  await assert.rejects(down.change({ type: "COVENANT" }, "0", "covenant_publish", "x", "why"), /no database/);
});

it("shows what became of the notifications of the last week", async () => {
  const none = await (await start({ system: SMALL })).send("/system");
  assert.match(none.body, /系统推送\(最近 7 天\)<\/h2><p>开关现在关着,登记过的手机 0 台。<\/p><p class="muted">这 7 天没有发过推送。<\/p>/);
  const push: PushResults = { on: true, phones: 3, waiting: 4, results: [
    { platform: "android", stage: "RECEIPT", result: "InvalidCredentials", n: 2 }, { platform: "android", stage: "SEND", result: "OK", n: 1010 },
    { platform: "ios", stage: "RECEIPT", result: "DeviceNotRegistered", n: 1 }, { platform: "ios", stage: "RECEIPT", result: "NONE", n: 3 },
    { platform: "ios", stage: "RECEIPT", result: "OK", n: 1000 }, { platform: "ios", stage: "SEND", result: "DeviceNotRegistered", n: 5 },
    { platform: "ios", stage: "SEND", result: "OK", n: 10 }, { platform: "ios", stage: "SEND", result: "SOMETHING_NEW", n: 1 }] };
  const { body } = await (await start({ system: SMALL, push_results: push })).send("/system");
  const rows = [...body.slice(body.indexOf("系统推送")).matchAll(/<tr><td>([^<]*)<\/td><td class="num">([^<]*)<\/td><\/tr>/g)].map(m => [m[1], m[2]]);
  assert.deepEqual(rows, [["交给推送服务(Expo)了", "1,020"], ["苹果或谷歌收下了", "1,000"], ["还在等回执(要等约 15 分钟)", "4"], ["没有等到回执", "13"],
    ["没发成:推送凭证不对或过期了,要前端重新配置", "2"], ["没发成:这台手机收不到了(卸载了 App,或者关掉了通知),已经不再发给它", "6"], ["没发成:SOMETHING_NEW", "1"]]);
});
const SMALL: SystemInfo = { databaseBytes: 1024, connections: 1, maxConnections: 60, startedAt: AT, version: "17.4", tables: [] };
/** The one in control of the data, to whom every page is open. */
const CHIEF = { login: "admin_test", supervisor: true, data: "CLEAR", creditsToday: 0, limits: { creditsPerAction: 500, creditsPerDay: 2000, chatAccessHours: 24, updatedAt: AT } };
