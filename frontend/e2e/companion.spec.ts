import type { ChatSettings, CompanionConnection, CompanionMemory, CompanionPersona, CompanionSkills, DiaryEntry, DiaryPage, DiarySettings, HomeChanges, Wallet, WalletEntryPage } from "../../contracts/chat.ts";
import type { ControlsResource } from "../src/contracts.ts";
import { back, button, expect, live, signIn, tab, test, words } from "./app.ts";
import { Refusal, type FakeApi } from "./fake-api.ts";
import type { Page } from "@playwright/test";

// A Companion's own settings, its days and its diary.
test.skip(live, "要让服务器给出这些回答，只能对着假接口跑");

const OWNER = "00000000-0000-0000-0000-0000000001a1", COMPANION = "00000000-0000-0000-0000-0000000002a1";
const of = (path: string) => `/v0/companions/${COMPANION}/${path}`;
const settings: ChatSettings = { groupActivity: "NORMAL", companionInteraction: "NORMAL", model: null, voice: null, preferredUserTitle: null,
  autoMemory: "SOMETIMES", proactive: "OFF", replyRules: [], revision: 3 };
const persona: CompanionPersona = { companionId: COMPANION, displayName: "SampleCompanion", version: 1, updatedAt: "2026-12-01T00:00:00Z", body: "爱看云。", dialogueExamples: "",
  identitySummary: "", personaTraits: "", speakingStyle: "", values: "", boundaries: "", aspirations: "" };
const own = (connection: Partial<CompanionConnection>): CompanionConnection =>
  ({ kind: "PLATFORM", name: null, model: null, baseUrl: null, keyHint: null, provider: null, connectedAt: null, ...connection });

async function openSettings(page: Page, api: FakeApi) {
  api.instead.set(of("chat-settings"), settings);
  await signIn(page);
  await button(page, "聊天").click();
  await button(page, "聊天设置").click();
}

test("技能开满 5 个：标题写着上限，再开一个说先关掉一个，新写的默认不启用", async ({ page, api }) => {
  const skills: CompanionSkills = { maxEnabled: 5, own: [], shared: [],
    official: Array.from({ length: 6 }, (_, n) => ({ id: `s${n}`, title: `技能${n}`, summary: "", enabled: n < 5 })) as CompanionSkills["official"] };
  api.instead.set(of("skills"), skills);
  api.instead.set(`PUT ${of("skills/s5")}`, new Refusal(409, "INVALID_STATE"));
  await openSettings(page, api);
  await button(page, /技能/).click();
  await expect(page.getByText("已开启 5 / 5")).toBeVisible();
  await page.getByRole("switch", { name: "技能5" }).click();
  await expect(page.getByText("最多同时打开 5 个技能，先关掉一个。")).toBeVisible();
  await button(page, "新增自定义技能").click();
  await expect(page.getByRole("switch", { name: "启用条目" })).toHaveAttribute("aria-checked", "false");
});

test("从技能设置去技能广场，按返回回到技能设置", async ({ page, api }) => {
  api.instead.set(of("skills"), { maxEnabled: 5, own: [], shared: [], official: [] } satisfies CompanionSkills);
  api.instead.set("/v0/shared-skills", { items: [], nextCursor: null });
  await openSettings(page, api);
  await button(page, /技能/).click();
  await button(page, "技能广场").click();
  await expect(page.getByRole("heading", { name: "技能广场" })).toBeVisible();
  await back(page);
  await expect(page.getByRole("heading", { name: "技能", exact: true })).toBeVisible();
  await back(page);
  await expect(page.getByRole("heading", { name: "聊天设置" })).toBeVisible();
});

test("接了自己的服务：用不到的设置页写明用不到；保存还没完也能返回", async ({ page, api }) => {
  api.instead.set(of("connection"), own({ kind: "EXTERNAL", name: "小屋" }));
  api.instead.set(of("memories"), { items: [] });
  api.instead.set(of("world"), { items: [] });
  await openSettings(page, api);
  await button(page, /记忆管理/).click();
  await expect(page.getByText("现在由你自己的服务回复，它收不到这一页的内容。")).toBeVisible();
  // The answer never comes.
  api.late.set(`PUT ${of("chat-settings")}`, new Promise(() => undefined));
  await page.getByRole("tab", { name: "经常" }).click();
  await button(page, "返回上一页").click();
  await expect(page.getByRole("heading", { name: "聊天设置" })).toBeVisible();
  await button(page, /你的称呼/).click();
  await expect(page.getByText(/它收不到这一页的内容/)).toHaveCount(0);
  // Nor does a deletion wait for it.
  await button(page, "返回上一页").click();
  const deleted = page.waitForRequest(request => request.method() === "DELETE" && request.url().includes("/v0/chats/"));
  await button(page, /删除会话/).click();
  await button(page, "确认删除").click();
  await deleted;
});

test("在人设页改名字，改完回到原来的地方，小家还是原来那位的", async ({ page, api }) => {
  const id = "00000000-0000-4000-8000-0000000001b1", other = "00000000-0000-0000-0000-0000000002a2";
  const one = (companionId: string, displayName: string) => ({ companionId, displayName, identityId: `i-${displayName}`, identityVersion: 1, approvedFields: [], status: "ACTIVE", socialReady: false });
  api.instead.set("/v0/companions", { items: [one(COMPANION, "SampleCompanion"), one(other, "旧名字")] });
  api.instead.set(`/v0/companions/${other}/chat-settings`, settings);
  api.instead.set(`/v0/companions/${other}/persona`, { ...persona, companionId: other, displayName: "旧名字" });
  api.instead.set("/v0/companion-imports", { id, status: "REVIEWABLE", findings: [], draft: { candidates: [{ id: "name", field: "displayName", value: "小满", approvable: true }] } });
  api.instead.set(`/v0/companion-imports/${id}/approve`, { id: "i2", companionId: other, version: 2, displayName: "小满", sourceManifest: {}, contentHash: "0",
    createdBy: "IMPORT_FIREWALL", approvedByOwnerAt: "2026-12-24T00:00:00Z" });
  await signIn(page);
  await tab(page, "我的").click();
  await button(page, "打开 旧名字 的主页").click();
  await button(page, "更多主页操作").click();
  await words(page, "聊天设置").click();
  await button(page, /人设与示例对话/).click();
  await button(page, /^名字/).click();
  const name = page.getByRole("textbox", { name: "名字" });
  await expect(name).toHaveValue("旧名字");
  await expect(button(page, "保存名字")).toBeDisabled();
  await name.fill("小满");
  const imported = page.waitForRequest(request => request.method() === "POST" && request.url().endsWith("/v0/companion-imports"));
  const approved = page.waitForRequest(request => request.url().endsWith(`${id}/approve`));
  await button(page, "保存名字").click();
  expect((await imported).postDataJSON()).toEqual({ name: "小满" });
  expect((await approved).postDataJSON()).toEqual({ approvedCandidateIds: ["name"], companionId: other });
  await expect(page.getByRole("heading", { name: "人设与示例对话" })).toBeVisible();
  // As a person would: in the same instant Back still belongs to the page that has just closed.
  await page.waitForTimeout(300);
  await back(page);
  await expect(page.getByRole("heading", { name: "聊天设置" })).toBeVisible();
  await expect.poll(() => page.evaluate(key => localStorage.getItem(key), `companion:home-selected:v1:${OWNER}`)).toBe(COMPANION);
});

test("删会话写明提醒一起删；删家机写明相册里有几张照片只在这台手机上", async ({ page, api }) => {
  const photo = (id: string) => ({ id, kind: "local_photo", localPath: `${id}.jpg`, createdAt: "2026-12-20T00:00:00Z", remoteId: null, syncStatus: "local_only" });
  await page.addInitScript(([key, value]) => localStorage.setItem(key!, value!), [`cw:v1:owner:${OWNER}:home:${COMPANION}:album:index`,
    JSON.stringify({ schemaVersion: 1, items: [photo("a"), photo("b")] })]);
  await openSettings(page, api);
  await button(page, /删除会话/).click();
  await expect(page.getByText(/还没到时间的提醒，和 TA 对更早聊天的小结，也会一起删掉/)).toBeVisible();
  await button(page, "取消").click();
  await button(page, /删除这位家机/).click();
  await expect(page.getByText(/相册里的 2 张照片只存在这台手机上/)).toBeVisible();
});

test("接自己的 Key：看得到用的是哪个模型，模型名被拒时直接打开那一栏", async ({ page, api }) => {
  api.instead.set("/v0/features", { groupChatCreate: false, groupChatSend: false, connections: true, voiceInput: true, version: "0.11.0" });
  await openSettings(page, api);
  await button(page, /高级设置/).click();
  await button(page, /家机连接方式/).click();
  await button(page, /配置自带 API Key/).click();
  await button(page, /选择服务商/).click();
  await page.getByRole("radio", { name: "DeepSeek" }).click();
  await expect(page.getByText("推荐模型 · deepseek-flash")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "模型名称" })).toHaveCount(0);
  await page.getByRole("textbox", { name: /API Key/ }).fill("sk-test-12345678");
  await page.getByRole("checkbox").click();
  api.instead.set(`PUT ${of("connection")}`, { result: "ERROR", httpStatus: 402, connection: own({}) });
  await button(page, "测试并启用").click();
  await expect(page.getByText(/密钥没问题，但账户余额不足/)).toBeVisible();
  api.instead.set(`PUT ${of("connection")}`, { result: "ERROR", httpStatus: 400, connection: own({}) });
  await button(page, "测试并启用").click();
  await expect(page.getByText(/HTTP 400.*请换一个模型名/)).toBeVisible();
  await expect(page.getByRole("textbox", { name: "模型名称" })).toHaveValue("deepseek-flash");
});

test("生日在首页和纪念日里是同一个倒数，过去多久写在旁边", async ({ page, api }) => {
  api.instead.set(of("days"), { today: "2026-12-24", together: null, firsts: [{ kind: "FIRST_MESSAGE", date: "2026-08-07" }],
    items: [{ id: "d", kind: "CUSTOM", title: "TA 的生日", date: "1998-01-10", endedOn: null, createdAt: "2026-12-01T00:00:00Z" }] });
  await signIn(page);
  await expect(page.getByText(/还有 17 天/).first()).toBeVisible();
  await button(page, /^纪念日/).click();
  await expect(words(page, "还有 17 天")).toBeVisible();
  await expect(page.getByText(/1998\.01\.10 · 10575 天前/)).toBeVisible();
  await expect(words(page, "139 天前")).toBeVisible();
});

test("日记写明是 AI 生成的；读过的那篇，回到小家不再说 TA 写了新日记", async ({ page, api }) => {
  const entry: DiaryEntry = { id: "00000000-0000-4000-9000-0000000000d1", companionId: COMPANION, body: "今天下雨了。", writtenAt: "2026-12-24T01:00:00Z" };
  const changes: HomeChanges = { since: "2026-12-24T00:00:00Z", weeklyDue: false, items: [{ kind: "DIARY", count: 1, entryId: entry.id }] };
  api.instead.set(of("home-changes"), changes);
  api.instead.set(`GET ${of("diary")}`, { items: [entry], nextCursor: null, writing: false } satisfies DiaryPage);
  api.instead.set(`POST ${of("diary")}`, { status: "NOT_DUE", entry: null, nextAt: null, failure: null });
  await signIn(page);
  await tab(page, "小家").click();
  await button(page, /SampleCompanion写了 1 篇日记/).click();
  await expect(words(page, "今天下雨了。").first()).toBeVisible();
  await expect(page.getByText(/1 \/ 1 · AI 生成/).first()).toBeVisible();
  // Back closes the book first, as the arrow on it does.
  await back(page);
  await expect(button(page, "打开 SampleCompanion 的日记")).toBeVisible();
  await button(page, "返回上一页").click();
  await expect(button(page, "聊天")).toBeVisible();
  await expect.poll(() => api.asked.filter(asked => asked === `GET ${of("home-changes")}`).length).toBeGreaterThan(1);
  await expect(page.getByText(/写了 1 篇日记/)).toHaveCount(0);
});

test("小家里的互动没送到：说一声，不让人以为 TA 知道了", async ({ page, api }) => {
  api.instead.set(`POST ${of("actions")}`, new Refusal(409, "INVALID_STATE"));
  await signIn(page);
  await button(page, "互动").click();
  await button(page, "挥手").click();
  await expect(page.getByText("刚才的互动没送到，稍后再试。")).toBeVisible({ timeout: 20_000 });
});

test("改一条记忆：点开就能改；太旧的服务器上只能看和删；已经不在的说清楚", async ({ page, api }) => {
  const memory = (id: string, body: string): CompanionMemory => ({ id, body, source: "AUTO", createdAt: "2026-12-23T00:00:00Z" });
  const kept = { items: [memory("m1", "喝咖啡不加糖"), memory("m2", "怕打雷")] };
  api.instead.set(of("memories"), kept);
  api.version = "0.11.0";
  await openSettings(page, api);
  await button(page, /记忆管理/).click();
  await button(page, "编辑记忆：喝咖啡不加糖").click();
  const words = page.getByRole("textbox", { name: "记忆正文" });
  await expect(words).toHaveValue("喝咖啡不加糖");
  await expect(button(page, "保存")).toBeDisabled();
  await words.fill("喝咖啡加一点糖");
  api.instead.set(`PATCH ${of("memories/m1")}`, { ...memory("m1", "喝咖啡加一点糖"), source: "OWNER" });
  const sent = page.waitForRequest(request => request.method() === "PATCH");
  await button(page, "保存").click();
  expect((await sent).postDataJSON()).toEqual({ body: "喝咖啡加一点糖" });
  await expect(words).toHaveCount(0);
  await expect(button(page, "编辑记忆：喝咖啡加一点糖")).toBeVisible();
  await expect(page.getByText("手动添加")).toHaveCount(1);

  await button(page, "编辑记忆：怕打雷").click();
  await words.fill("怕打雷，也怕黑");
  api.instead.set(of("memories"), { items: [{ ...memory("m1", "喝咖啡加一点糖"), source: "OWNER" }] });
  await button(page, "保存").click();
  await expect(page.getByText(/这条记忆已经不在了/)).toBeVisible();
  await expect(words).toHaveValue("怕打雷，也怕黑");
  await page.getByRole("dialog").getByRole("button", { name: "返回上一页" }).click();
  await expect(page.getByText("怕打雷")).toHaveCount(0);
});

test("积分打开时有明细：一页一页往下看；没打开时没有这一行", async ({ page, api }) => {
  const at = "2026-12-20T04:00:00Z";
  const pages: WalletEntryPage[] = [{ nextCursor: at, items: [
    { at, kind: "USE", purpose: "CHAT", credits: -12, running: true, companion: { companionId: COMPANION, displayName: "SampleCompanion", avatar: null } }] },
    { nextCursor: null, items: [{ at, kind: "GRANT", purpose: null, credits: 500, running: false, companion: null }] }];
  api.version = "0.11.0";
  await openSettings(page, api);
  const usage = button(page, /自动活动与用量/);
  await usage.click();
  await expect(words(page, "平台积分未启用")).toBeVisible();
  await expect(button(page, "积分明细")).toHaveCount(0);
  await button(page, "返回上一页").click();
  api.instead.set("GET /v0/wallet", { enabled: true, state: "ACTIVE", available: 488, freeCredits: 488, paidCredits: 0, reserved: 12, creditsPerCent: 10, priceVersion: "1", version: 1 } satisfies Wallet);
  api.instead.set("GET /v0/wallet/entries", { get items() { return pages[0]!.items; }, get nextCursor() { return pages.shift()!.nextCursor; } });
  await usage.click();
  await button(page, /积分明细/).click();
  await expect(words(page, "回复")).toBeVisible();
  await expect(page.getByText(/SampleCompanion · 还没结束，数字可能变/)).toBeVisible();
  await expect(words(page, "赠送")).toHaveCount(0);
  await button(page, "加载更多").click();
  await expect(words(page, "赠送")).toBeVisible();
  await expect(words(page, "+500")).toBeVisible();
  await expect(words(page, "回复")).toBeVisible();
  await expect(button(page, "加载更多")).toHaveCount(0);
  await button(page, "返回上一页").click();
  await expect(page.getByRole("heading", { name: "自动活动与用量" })).toBeVisible();
});

for (const version of ["0.10.0", "0.11.0"]) test(`日记频率：${version} 的服务器${version === "0.11.0" ? "在晚上写，写明晚上 9 点以后" : "随时会写，不说晚上"}`, async ({ page, api }) => {
  api.version = version;
  api.instead.set("GET /v0/controls", { companionId: COMPANION, schemaVersion: 1, revision: 1,
    settings: { socialTwinVisibility: "PUBLIC", socialAutonomyMode: "QUIET", memorySharingScope: "PERMISSION_GATED_SOCIAL_ONLY", notificationsEnabled: true },
    supported: { socialTwinVisibility: ["PRIVATE", "PUBLIC"], socialAutonomyMode: ["QUIET"], memorySharingScope: ["PERMISSION_GATED_SOCIAL_ONLY"], notificationsEnabled: true } } satisfies ControlsResource);
  api.instead.set(of("diary-settings"), { frequency: "DAILY", autoWrite: true, revision: 1 } satisfies DiarySettings);
  await signIn(page);
  await tab(page, "我的").click();
  await button(page, /SampleCompanion.*主页/).click();
  await button(page, "更多主页操作").click();
  await button(page, /社区公开设置$/).click();
  await expect(page.getByText(version === "0.11.0" ? "打开日记本时会检查；不打开的话，会在晚上 9 点以后写。" : "打开日记本时会检查，后台也会检查。")).toBeVisible();
});

test("设置还在存就离开了，后来没存上：在别的页面也说一声", async ({ page, api }) => {
  await openSettings(page, api);
  await button(page, /你的称呼/).click();
  await page.getByRole("textbox", { name: "你的称呼" }).fill("小鱼");
  const answer = Promise.withResolvers<void>();
  api.late.set(`PUT ${of("chat-settings")}`, answer.promise);
  api.instead.set(`PUT ${of("chat-settings")}`, new Refusal(409, "REQUEST_CONFLICT"));
  await button(page, "返回上一页").click();
  await expect(page.getByRole("heading", { name: "聊天设置" })).toBeVisible();
  await button(page, "返回上一页").click();
  await expect(page.getByRole("heading", { name: "聊天设置" })).toHaveCount(0);
  await expect(page.getByText(/没有存上/)).toHaveCount(0);
  answer.resolve();
  await expect(page.getByText(/刚才的聊天设置没有存上/)).toBeVisible();
});

test("人设被拒绝：原因留在页面上，读屏只念一次", async ({ page, api }) => {
  api.instead.set(of("persona"), persona);
  api.instead.set(`PUT ${of("persona")}`, new Refusal(422, "PERSONA_REFUSED"));
  await openSettings(page, api);
  await button(page, /人设与示例对话/).click();
  await button(page, /人设正文/).click();
  await page.getByRole("textbox", { name: "人设正文" }).fill("我的密码是");
  await button(page, "完成").click();
  const reason = "这一栏包含不允许保存的内容，请修改后重试。";
  await expect(page.getByRole("alert").filter({ hasText: reason })).toHaveCount(1);
  await expect(page.getByRole("alert")).toHaveCount(0, { timeout: 15_000 });
  await expect(words(page, reason)).toBeVisible();
});

const zones = (page: Page) => {
  const told: unknown[] = [];
  page.on("request", request => { if (request.method() === "PUT" && request.url().endsWith("/v0/owner/time-zone")) told.push(request.postDataJSON()); });
  return told;
};
async function leaveAndReturn(page: Page) {
  for (const state of ["hidden", "visible"]) await page.evaluate(value => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
}

test("手机的时区：登录后报一次，回来时变了再报；没报成的下次回来再报", async ({ page, api }) => {
  const told = zones(page);
  api.version = "0.11.0";
  api.instead.set("PUT /v0/owner/time-zone", 503);
  await signIn(page);
  await expect.poll(() => told).toEqual([{ timeZone: "Asia/Shanghai" }]);
  api.instead.set("PUT /v0/owner/time-zone", {});
  await leaveAndReturn(page);
  await expect.poll(() => told.length).toBe(2);
  await leaveAndReturn(page);
  await page.waitForTimeout(500);
  expect(told).toHaveLength(2);
  await page.evaluate(() => {
    const read = Intl.DateTimeFormat.prototype.resolvedOptions;
    Intl.DateTimeFormat.prototype.resolvedOptions = function () { return { ...read.call(this), timeZone: "Europe/London" }; };
  });
  await leaveAndReturn(page);
  await expect.poll(() => told[2]).toEqual({ timeZone: "Europe/London" });
});

test("旧服务器不认识时区这个请求：不发", async ({ page, api }) => {
  const told = zones(page);
  await signIn(page);
  await expect.poll(() => api.asked).toContain("GET /v0/features");
  await page.waitForTimeout(500);
  expect(told).toEqual([]);
});
