import type { ChatModelList, ChatSettings, ConnectionSaveResult, ConnectionTest } from "../../contracts/chat.ts";
import type { DmList } from "../../contracts/dms.ts";
import type { ImportReview } from "../src/contracts.ts";
import { CHAT_LOG_CONSENT } from "../../contracts/legal.ts";
import { API, SUPABASE } from "./addresses.ts";
import { back, button, expect, expected, live, signIn, tab, test, words } from "./app.ts";
import { CHAT, DM, Refusal, type FakeApi } from "./fake-api.ts";
import { ACCESS_TOKEN, ACCOUNT } from "./fake-supabase.ts";
import type { Page } from "@playwright/test";

// Pages that are mostly forms and menus, each way through them once.
test.skip(live, "要让服务器给出这些回答，只能对着假接口跑");

const COMPANION = "00000000-0000-0000-0000-0000000002a1", IMPORT = "00000000-0000-4000-8000-0000000001b0", NEW = "00000000-0000-0000-0000-0000000002a9";
const APPROVE = `/v0/companion-imports/${IMPORT}/approve`;
const field = (page: Page, name: string | RegExp) => page.getByRole("textbox", { name, exact: typeof name === "string" });
const sent = (page: Page, method: string, path: string) => page.waitForRequest(request => request.method() === method && new URL(request.url()).pathname === path).then(request => request.postDataJSON() as unknown);
const review = (parserVersion: string, parts: readonly (readonly [id: string, field: string, value: unknown])[]): ImportReview => ({ id: IMPORT, status: "REVIEWABLE", statusHistory: [], originalSha256: "0", byteLength: 1,
  parserVersion, policyVersion: "1", sourceFormat: "CHARACTER_CARD_JSON_V2", findings: [],
  draft: { candidates: parts.map(([id, field, value]) => ({ id, field, value, sourcePath: "$", sourceTrust: "EXTERNAL_UNTRUSTED", approvable: true, blockedByFindingIds: [] })) } });

const closeSheet = async (page: Page) => {
  await page.getByRole("dialog").getByRole("button", { name: "关闭弹层" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
};

/** On the page that asks what to add, with everything open that a server of today has. */
async function adding(page: Page, api: FakeApi, name = "小满") {
  api.instead.set("/v0/features", { groupChatCreate: false, groupChatSend: false, connections: true, voiceInput: true, version: "0.11.0", aiCompanionImport: true, chatLogTwin: true });
  api.instead.set(APPROVE, { id: "i1", companionId: NEW, version: 1, displayName: name, sourceManifest: {}, contentHash: "0", createdBy: "IMPORT_FIREWALL", approvedByOwnerAt: "2026-12-23T00:00:00Z" });
  api.instead.set("/v0/companion-imports", review("character-card-json/0.4.0", [["name", "displayName", name], ["body", "body", "慢热"]]));
  await signIn(page);
  await tab(page, "我的").click();
  await button(page, "添加家机").click();
}

test("自己填写：退出前先问，核对时能回去改，回去时写的都在，选好回复方式再建", async ({ page, api }) => {
  await adding(page, api);
  await button(page, /新建家机/).click();
  await button(page, /从零创建/).click();
  await field(page, "名字").fill("小满");
  await field(page, "简介（选填）").fill("大学摄影社认识的");
  await field(page, "性格（选填）").fill("爱开玩笑");
  await button(page, "返回").click();
  await expect(page.getByText("离开会放弃本次编辑。你也可以留在此页继续填写。")).toBeVisible();
  await button(page, "继续编辑").click();
  const body = sent(page, "POST", "/v0/companion-imports");
  await button(page, "预览资料").click();
  expect(await body).toMatchObject({ name: "小满", description: "大学摄影社认识的", personality: "爱开玩笑" });
  await expect(page.getByRole("heading", { name: "核对家机资料" })).toBeVisible();
  await expect(button(page, "名字不对")).toHaveCount(1);
  await button(page, "返回").click();
  await expect(field(page, "名字")).toHaveValue("小满");
  await expect(field(page, "简介（选填）")).toHaveValue("大学摄影社认识的");
  await button(page, "预览资料").click();
  await button(page, "下一步").click();
  await expect(page.getByRole("heading", { name: "选择回复方式" })).toBeVisible();
  await expect(page.getByRole("radio", { name: /平台托管/ })).toBeChecked();
  await button(page, "返回").click();
  await button(page, "下一步").click();
  await button(page, "完成入驻").click();
  await expect(button(page, "稍后设置")).toBeVisible();
});

test("放弃自己填写的资料以后，再进来是空的；从零创建不带角色卡那一页写的名字", async ({ page, api }) => {
  await adding(page, api);
  await button(page, /带入已有家机/).click();
  await words(page, "角色卡 App").click();
  await words(page, "角色卡").click();
  await field(page, "粘贴角色卡").fill("{ 不完整");
  await field(page, /TA 的名字/).fill("卡里的名字");
  await button(page, "核对角色卡").click();
  await expect(page.getByText(/这份角色卡格式不完整/)).toBeVisible();
  await field(page, "粘贴角色卡").fill(JSON.stringify({ spec: "chara_card_v2", data: { description: "没有名字" } }));
  await button(page, "核对角色卡").click();
  await expect(page.getByText("请补填家机名字，再核对资料。")).toBeVisible();
  await field(page, "家机名字").fill("补的名字");
  const body = sent(page, "POST", "/v0/companion-imports");
  await button(page, "核对角色卡").click();
  expect(await body).toMatchObject({ data: { name: "补的名字", description: "没有名字" } });
  await button(page, "返回").click();
  await button(page, "返回").click();
  await button(page, "放弃更改").click();
  await words(page, "自己写下来").click();
  await expect(field(page, "名字")).toHaveValue("");
  await button(page, "返回").click();
  await words(page, "角色卡").click();
  await expect(field(page, "粘贴角色卡")).toHaveValue("");
  await expect(field(page, /TA 的名字（选填/)).toHaveValue("");
});

test("用聊天记录做分身：勾了声明才能识别，挑人、起名，核对时示例默认不勾", async ({ page, api }) => {
  await adding(page, api, "阿远");
  api.instead.set("/v0/chat-logs/speakers", { format: "WHATSAPP_TEXT", messages: 90, speakers: [{ id: "s1", name: "我", messages: 50, self: true }, { id: "s2", name: "远", messages: 40, self: false }] });
  api.instead.set("/v0/companion-imports/chat-log", { ...review("chat-log/0.1.0", [["name", "displayName", "阿远"], ["style", "speakingStyle", "短句"], ["lines", "dialogueExamples", "在吗"]]),
    chatLog: { format: "WHATSAPP_TEXT", messages: 40, examples: 3 } });
  await button(page, /带入已有家机/).click();
  await words(page, "照着一个真人做分身").click();
  const consent = page.getByRole("checkbox", { name: CHAT_LOG_CONSENT.text });
  await expect(consent).toBeDisabled();
  await field(page, "粘贴聊天记录").fill("远：在吗");
  await expect(button(page, "上传并识别说话人")).toBeDisabled();
  await consent.click();
  await button(page, "上传并识别说话人").click();
  await expect(page.getByText("已识别 WhatsApp 文本 · 共 90 条消息")).toBeVisible();
  await expect(page.getByRole("radio", { name: /远/ })).toBeChecked();
  await expect(button(page, "生成家机资料")).toBeDisabled();
  await field(page, "家机名字").fill("阿远");
  api.instead.set("POST /v0/companion-imports/chat-log", new Refusal(400, "CHAT_LOG_TOO_SHORT"));
  await button(page, "生成家机资料").click();
  await expect(page.getByText(/该说话人的有效文字消息不足/)).toBeVisible();
  api.instead.delete("POST /v0/companion-imports/chat-log");
  const body = sent(page, "POST", "/v0/companion-imports/chat-log");
  await button(page, "生成家机资料").click();
  expect(await body).toEqual({ text: "远：在吗", speaker: "s2", name: "阿远", consent: true });
  await expect(page.getByText(/整理 40 条消息、3 组真实对话/)).toBeVisible();
  await expect(page.getByText("示例可能含真实对话，请核对后再勾选。")).toBeVisible();
  await expect(page.getByText("有 1 条没有勾选，不会带过去。")).toBeVisible();
  await button(page, "下一步").click();
  const approved = sent(page, "POST", APPROVE);
  await button(page, "完成入驻").click();
  expect(await approved).toEqual({ approvedCandidateIds: ["name", "style"] });
});

test("官方导出的对话：在手机上读，挑出和 TA 的，只发挑中的，写明留下了几组", async ({ page, api }) => {
  await adding(page, api, "小满");
  api.instead.set("/v0/companion-imports/ai-chat", { ...review("ai-chat/0.1.0", [["name", "displayName", "小满"], ["lines", "dialogueExamples", "早"]]), aiChat: { messages: 11, examples: 2 } });
  const talk = (title: string, day: number, count: number) => ({ uuid: title, name: title, chat_messages: Array.from({ length: count * 2 }, (_, n) =>
    ({ sender: n % 2 ? "assistant" : "human", text: `${title} ${n}`, created_at: `2026-12-0${day}T00:00:${String(n).padStart(2, "0")}Z` })) });
  await button(page, /带入已有家机/).click();
  await words(page, "Claude").click();
  await words(page, "官方导出的对话").click();
  await expect(page.getByText(/Settings → Privacy → Export data/)).toBeVisible();
  await expect(page.getByText(/数据管理/)).toHaveCount(0);
  const picker = page.waitForEvent("filechooser");
  await button(page, "选择导出文件").click();
  await (await picker).setFiles({ name: "conversations.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify([talk("和小满", 1, 11), talk("写代码", 2, 3)])) });
  await expect(page.getByText(/共 2 个对话/)).toBeVisible();
  await field(page, "查找").fill("小满");
  await expect(page.getByRole("checkbox")).toHaveCount(1);
  await page.getByRole("checkbox", { name: /和小满/ }).click();
  await expect(page.getByText(/已选 1 个对话，其中 TA 说了 11 条/)).toBeVisible();
  await expect(button(page, "发送并整理")).toBeDisabled();
  await field(page, "家机名字").fill("小满");
  const body = sent(page, "POST", "/v0/companion-imports/ai-chat");
  await button(page, "发送并整理").click();
  expect(await body).toMatchObject({ name: "小满" });
  expect(JSON.stringify(await body)).not.toContain("写代码");
  await expect(page.getByText(/从 TA 的 11 条回复里整理，留下 2 组/)).toBeVisible();
  await button(page, "返回").click();
  await expect(page.getByText(/已选 1 个对话/)).toBeVisible();
});

test("连接外部服务：家机先存下，连不上可以重试，也可以留着家机以后再连", async ({ page, api }) => {
  await adding(page, api, "远方");
  const answer = (result: ConnectionTest) => api.instead.set(`PUT /v0/companions/${NEW}/connection`,
    { result, connection: { kind: "PLATFORM", name: null, model: null, baseUrl: null, keyHint: null, provider: null, connectedAt: null } } satisfies ConnectionSaveResult);
  answer("AUTH_FAILED");
  await button(page, /带入已有家机/).click();
  await words(page, "我自己的 Agent").click();
  await words(page, "连接外部 HTTPS 服务").click();
  await field(page, "家机名称").fill("远方");
  await field(page, "完整接口地址（HTTPS）").fill("http://example.com/chat");
  await expect(button(page, "保存家机并测试连接")).toBeDisabled();
  await page.getByRole("checkbox").click();
  await button(page, "保存家机并测试连接").click();
  await expect(page.getByText(/请输入有效的 HTTPS 接口地址/)).toBeVisible();
  await field(page, "完整接口地址（HTTPS）").fill("https://example.com/chat");
  // Another address: what was agreed to is asked again.
  await expect(page.getByRole("checkbox")).not.toBeChecked();
  await field(page, "访问密钥（Bearer Token）").fill("token-12345");
  await page.getByRole("checkbox").click();
  const body = sent(page, "PUT", `/v0/companions/${NEW}/connection`);
  await button(page, "保存家机并测试连接").click();
  expect(await body).toEqual({ kind: "EXTERNAL", name: "远方", endpoint: "https://example.com/chat", bearerToken: "token-12345", consent: true });
  await expect(page.getByText("「远方」已保存，外部连接还未启用。")).toBeVisible();
  const imports = () => api.asked.filter(asked => asked === "POST /v0/companion-imports").length;
  expect(imports()).toBe(1);
  await button(page, "重试连接").click();
  await expect(button(page, "重试连接")).toBeEnabled();
  expect(imports()).toBe(1);
  await button(page, "保留家机，稍后再连接").click();
  await expect(page.getByText(/家机已保存。离开会放弃未启用的外部连接配置/)).toBeVisible();
  await button(page, "放弃更改").click();
  await expect(page.getByRole("heading", { name: "连接外部 HTTPS 服务" })).toHaveCount(0);
});

test("接自己电脑上的 Agent：没建成的能接着建；接给已有的家机先问一句", async ({ page, api }) => {
  await adding(page, api, "阿德");
  await button(page, /带入已有家机/).click();
  await words(page, "我自己的 Agent").click();
  await words(page, "连接自己的电脑").click();
  await expect(page.getByRole("heading", { name: "选择平台身份" })).toBeVisible();
  await button(page, /SampleCompanion/).click();
  await expect(page.getByText(/将为「SampleCompanion」打开本地 Agent 配置/)).toBeVisible();
  await button(page, "取消").click();
  await button(page, /新建本地家机/).click();
  await field(page, "家机显示名称").fill("阿德");
  await button(page, "返回").click();
  await expect(button(page, "保存并继续")).toBeVisible();
  await button(page, "继续编辑").click();
  api.instead.set(APPROVE, 500);
  await button(page, "保存新家机并继续").click();
  // There from the start, but only once the answer was no can it be pressed.
  await expect(button(page, "重试保存「阿德」")).toBeEnabled();
  await expect(button(page, "保存新家机并继续")).toBeDisabled();
  api.instead.set(APPROVE, { id: "i1", companionId: NEW, version: 1, displayName: "阿德", sourceManifest: {}, contentHash: "0", createdBy: "IMPORT_FIREWALL", approvedByOwnerAt: "2026-12-23T00:00:00Z" });
  await button(page, "重试保存「阿德」").click();
  await expect(field(page, "家机显示名称")).toHaveCount(0);
  expect(api.asked).toContain(`POST ${APPROVE}`);
});

test("家机已经在别处住着、只来社区：选已有的家机，不用再问就去拿地址", async ({ page, api }) => {
  await adding(page, api);
  await button(page, "添加家机的方式").click();
  await expect(page.getByRole("heading", { name: "搬家信" })).toBeVisible();
  await closeSheet(page);
  await button(page, /带入已有家机/).click();
  await words(page, "Claude").click();
  await words(page, "TA 不搬家，只来社区").click();
  await expect(page.getByRole("heading", { name: "TA 在这里是谁" })).toBeVisible();
  await button(page, /SampleCompanion/).click();
  await expect(page.getByRole("heading", { name: "TA 在这里是谁" })).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

/** The list with a conversation of each kind, all three with something unread. */
async function threeUnread(page: Page, api: FakeApi, kind: "chat" | "dm" | "official") {
  api.say("companion", "在呢", 120_000);
  api.dm("friend", "在吗", 60_000);
  api.dms = true;
  const support = (unread: number) => api.instead.set("GET /v0/badges", { dms: 0, chats: 0, support: unread, feedback: 0, dmRequests: 0, ownerInbox: 0, community: [] });
  support(1);
  api.instead.set("GET /v0/support", { items: [{ id: "00000000-0000-4000-8000-0000000000f1", kind: "NOTICE", body: "系统更新了", createdAt: "2026-12-20T00:00:00Z" }], unread: 1, nextCursor: null });
  api.instead.set("PUT /v0/support/read", { unread: 0 });
  await signIn(page);
  await tab(page, "消息").click();
  const row = { chat: button(page, /打开 SampleCompanion 的会话/), dm: button(page, /^SampleFriend/), official: button(page, /打开官方对话/) }[kind];
  const read = { chat: `PUT /v0/chats/${CHAT}/read`, dm: `PUT /v0/dms/${DM}/read`, official: "PUT /v0/support/read" }[kind];
  await expect(row).toHaveAccessibleName(/1 条未读/);
  expect(api.asked).not.toContain(read);
  return { row, read, support, menu: async (name: string) => {
    await row.click({ delay: 600 });
    await page.getByRole("dialog").getByRole("button", { name: new RegExp(`${name}$`) }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  } };
}

for (const [kind, called] of [["chat", "家机"], ["dm", "私信"], ["official", "官方"]] as const) test(`会话的长按菜单（${called}）：置顶、免打扰、标已读和未读`, async ({ page, api }) => {
  const { row, read, support, menu } = await threeUnread(page, api, kind);
  const answer = api.instead.get(read);
  api.instead.set(read, 500);
  await menu("标为已读");
  await expect(page.getByText(kind === "official" ? "未能标为已读，联网后请重试。" : "未能完成标为已读，请重试。")).toBeVisible();
  await expect(row).toHaveAccessibleName(/1 条未读/);
  if (answer) api.instead.set(read, answer); else api.instead.delete(read);
  api.asked.length = 0;
  if (kind === "official") support(0);
  await menu("标为已读");
  await expect.poll(() => api.asked).toContain(read);
  await expect(row).not.toHaveAccessibleName(/条未读/);
  await menu("标为未读");
  await expect(row).toHaveAccessibleName(/已标为未读/);
  await menu("标为已读");
  await expect(row).not.toHaveAccessibleName(/已标为未读/);
  await menu("置顶会话");
  await expect(row.getByLabel("已置顶")).toBeVisible();
  await menu("设为免打扰");
  await expect(row.getByLabel("已免打扰")).toBeVisible();
  await menu("取消免打扰");
  await menu("取消置顶");
  await expect(row.getByLabel("已置顶")).toHaveCount(0);
});

for (const kind of ["chat", "dm", "official"] as const) test(`会话的那一行写着最后一句是什么时候说的（${kind}）`, async ({ page, api }) => {
  const { row } = await threeUnread(page, api, kind);
  await expect(row).toContainText(/\d{1,2}:\d{2}|昨天|\d{1,2}月\d{1,2}日/);
});

for (const kind of ["chat", "dm", "official"] as const) test(`标为已读时断了网（${kind}）：${kind === "official" ? "说没成" : "这台手机上先算读过"}`, async ({ page, api, problems }) => {
  const { row, read, menu } = await threeUnread(page, api, kind);
  api.lost.add(read);
  await menu("标为已读");
  if (kind === "official") {
    await expect(page.getByText("未能标为已读，联网后请重试。")).toBeVisible();
    await expect(row).toHaveAccessibleName(/1 条未读/);
  } else {
    await expect(row).not.toHaveAccessibleName(/条未读/);
    await expect(page.getByText(/未能完成标为已读/)).toHaveCount(0);
  }
  expected(problems, /ERR_CONNECTION/);
});

test("陌生人消息收在一行里，点开看得到，翻得到更多", async ({ page, api }) => {
  api.dms = true;
  const from = (n: number) => ({ ...api.conversation(), id: `00000000-0000-4000-8000-00000000d0${n}0`, state: "REQUEST" as const, canSend: false,
    other: { ...api.conversation().other, id: `00000000-0000-4000-8000-00000000f0${n}0`, displayName: `陌生人${n}` } });
  await page.route(`${API}/v0/dms?*`, route => {
    const query = new URL(route.request().url()).searchParams;
    if (query.get("box") !== "requests") return route.fallback();
    const json = query.has("id") || query.has("cursor") ? { items: [from(2)], next: null } : { items: [from(1)], next: { at: "2026-12-01T00:00:00Z", id: from(1).id } };
    return route.fulfill({ json: json as unknown as DmList, headers: { "access-control-allow-origin": "*" } });
  });
  await signIn(page);
  await tab(page, "消息").click();
  await button(page, /陌生人消息（1\+）/).click();
  await expect(words(page, "陌生人1")).toBeVisible();
  await button(page, "更多请求").click();
  await expect(words(page, "陌生人2")).toBeVisible();
  await expect(button(page, /陌生人消息（2）/)).toBeVisible();
});

test("忘记密码：发验证码、设新密码、回到登录；两次不一样先说", async ({ page }) => {
  const headers = { "access-control-allow-origin": "*" };
  await page.route(`${SUPABASE}/auth/v1/recover**`, route => route.fulfill({ json: {}, headers }));
  await page.route(`${SUPABASE}/auth/v1/verify**`, route => route.fulfill({ headers, json: { access_token: ACCESS_TOKEN, refresh_token: "e2e", token_type: "bearer", expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: "00000000-0000-0000-0000-0000000000a1", aud: "authenticated", email: ACCOUNT.email, app_metadata: {}, user_metadata: {}, created_at: "2026-12-01T00:00:00Z" } } }));
  await page.goto("/");
  await field(page, "邮箱").fill(ACCOUNT.email);
  await field(page, "密码").fill("先写了密码");
  await button(page, "忘记密码").click();
  await expect(page.getByRole("heading", { name: "找回密码" })).toBeVisible();
  await expect(field(page, "邮箱")).toHaveValue(ACCOUNT.email);
  await expect(field(page, "密码")).toHaveCount(0);
  await button(page, "发送验证码").click();
  await expect(page.getByText("验证码已发送至邮箱，请输入验证码并设置新密码。")).toBeVisible();
  await expect(field(page, "邮箱")).not.toBeEditable();
  await field(page, "邮箱验证码").fill("123456");
  await field(page, "新密码").fill("a new password");
  await field(page, "确认新密码").fill("another password");
  await button(page, "重置密码").click();
  await expect(page.getByText("两次输入的密码不一致。")).toBeVisible();
  await field(page, "确认新密码").fill("a new password");
  await button(page, "显示新密码").click();
  await button(page, "重置密码").click();
  await expect(page.getByText("密码已重置，请使用新密码登录。")).toBeVisible();
  await expect(field(page, "邮箱验证码")).toHaveCount(0);
  await expect(button(page, "重置密码")).toHaveCount(0);
  await button(page, "返回登录").click();
  await expect(page.getByRole("heading", { name: "欢迎回来" })).toBeVisible();
  await expect(field(page, "密码")).toHaveValue("");
});

test("注册：要勾两项、两次密码一样；验证码错了留在这一步，对了直接登录", async ({ page }) => {
  const headers = { "access-control-allow-origin": "*" };
  const user = { id: "00000000-0000-0000-0000-0000000000a1", aud: "authenticated", email: ACCOUNT.email, app_metadata: {}, user_metadata: {}, identities: [{}], created_at: "2026-12-01T00:00:00Z" };
  let right = false;
  await page.route(`${SUPABASE}/auth/v1/signup**`, route => route.fulfill({ json: user, headers }));
  await page.route(`${SUPABASE}/auth/v1/resend**`, route => route.fulfill({ json: {}, headers }));
  await page.route(`${SUPABASE}/auth/v1/verify**`, route => right ? route.fulfill({ headers, json: { access_token: ACCESS_TOKEN, refresh_token: "e2e", token_type: "bearer", expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600, user } }) : route.fulfill({ status: 403, headers, json: { code: "otp_expired", message: "Token has expired or is invalid" } }));
  await page.goto("/");
  await button(page, "注册").click();
  await field(page, "邮箱").fill(ACCOUNT.email);
  await field(page, "密码").fill(ACCOUNT.password);
  await field(page, "确认密码").fill(ACCOUNT.password);
  const submit = button(page, "注册");
  await expect(submit).toBeDisabled();
  await field(page, /出生日期/).fill("1990-01-01");
  for (const box of await page.getByRole("checkbox").all()) await box.click();
  await submit.click();
  await expect(page.getByRole("heading", { name: "验证邮箱" })).toBeVisible();
  await field(page, "邮箱验证码").fill("111111");
  await button(page, "完成注册").click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(field(page, "邮箱验证码")).toHaveValue("111111");
  await button(page, "重发验证码").click();
  right = true;
  await field(page, "邮箱验证码").fill("222222");
  await button(page, "完成注册").click();
  await expect(tab(page, "小家")).toBeVisible();
});

test("聊天设置：选模型、换外观、置顶、写规则，各自存到各自的地方", async ({ page, api }) => {
  const of = (path: string) => `/v0/companions/${COMPANION}/${path}`;
  let kept: ChatSettings = { groupActivity: "NORMAL", companionInteraction: "NORMAL", model: null, voice: null, preferredUserTitle: null, autoMemory: "SOMETIMES", proactive: "OFF", replyRules: [], revision: 3 };
  api.instead.set("/v0/features", { groupChatCreate: true, groupChatSend: true, connections: true, voiceInput: true, version: "0.11.0", companionReach: true });
  api.instead.set("/v0/chat-models", { defaultModel: "m1", items: [{ id: "m1", name: "轻快", tier: "ECONOMY", available: true }, { id: "m2", name: "细致", tier: "PREMIUM", available: true }] } as unknown as ChatModelList);
  await page.route(`${API}${of("chat-settings")}`, route => {
    if (route.request().method() === "PUT") kept = { ...kept, ...route.request().postDataJSON() as Partial<ChatSettings>, revision: kept.revision + 1 };
    if (route.request().method() === "OPTIONS") return route.fallback();
    return route.fulfill({ json: kept, headers: { "access-control-allow-origin": "*" } });
  });
  await signIn(page);
  await button(page, "聊天").click();
  await button(page, "聊天设置").click();
  const heading = (name: string) => expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await button(page, /高级设置/).click();
  await expect(button(page, /使用默认模型/)).toHaveAttribute("aria-pressed", "true");
  await button(page, /细致/).click();
  await expect(button(page, /细致/)).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => kept.model).toBe("m2");
  await expect(button(page, "活跃")).toBeEnabled();
  await button(page, "活跃").click();
  await expect.poll(() => kept.groupActivity).toBe("ACTIVE");
  await expect(button(page, "热络")).toBeEnabled();
  await button(page, "热络").click();
  await expect.poll(() => kept.companionInteraction).toBe("LIVELY");
  await button(page, /正则替换/).click();
  await heading("正则替换");
  await back(page);
  await heading("高级设置");
  await back(page);
  await heading("聊天设置");
  await button(page, /主动找你/).click();
  await page.getByRole("tab", { name: "偶尔" }).click();
  await expect.poll(() => kept.proactive).toBe("SOMETIMES");
  await expect(page.getByText(/至少 8 小时没聊时/)).toBeVisible();
  await back(page);
  await button(page, /气泡皮肤与聊天背景/).click();
  await expect(words(page, "聊天背景")).toBeVisible();
  // The first one is the bubble, the second the background of the same name.
  const pink = button(page, "雾灰粉");
  await pink.first().click();
  await expect(pink.first()).toHaveAttribute("aria-pressed", "true");
  await expect(pink.nth(1)).toHaveAttribute("aria-pressed", "false");
  await back(page);
  await expect(button(page, /气泡皮肤与聊天背景.*雾灰粉/)).toBeVisible();
  await page.getByRole("switch", { name: "置顶会话" }).click();
  await expect(page.getByRole("switch", { name: "置顶会话" })).toBeChecked();
});

test("设置：主题在弹层里换，网页的缓存由浏览器管；退出前可以选一并删除相册", async ({ page }) => {
  await signIn(page);
  await tab(page, "我的").click();
  await button(page, "打开设置").click();
  await button(page, /主题皮肤/).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await closeSheet(page);
  await expect(page.getByRole("heading", { name: "设置" })).toBeVisible();
  await button(page, /清除缓存/).click();
  await expect(page.getByText("网页缓存由浏览器管理，请使用浏览器的缓存设置。")).toBeVisible();
  await closeSheet(page);
  await page.getByRole("radio", { name: "大", exact: true }).click();
  await expect(page.getByRole("radio", { name: "大", exact: true })).toBeChecked();
  const out = page.getByRole("dialog").getByRole("switch", { name: /一并删除/ });
  await button(page, /退出登录/).click();
  await out.click();
  await expect(page.getByText(/会从这台手机删除，无法恢复/)).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "取消" }).click();
  await button(page, /退出登录/).click();
  await expect(out).not.toBeChecked();
  await button(page, "确认退出").click();
  await expect(button(page, "登录")).toBeVisible();
});
