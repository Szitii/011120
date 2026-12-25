import type { Locator, Page } from "@playwright/test";
import type { AgentSettingsView } from "../../contracts/community.ts";
import type { ChatSettings, CompanionPersona, SupportPage } from "../../contracts/chat.ts";
import type { DmConversation, DmList, DmPage } from "../../contracts/dms.ts";
import type { LifeContinuityCollection, OwnerCompanionSummary } from "../src/contracts.ts";
import { API } from "./addresses.ts";
import { back, button, expect, live, signIn, tab, test, words } from "./app.ts";
import { CHAT, DM, Refusal } from "./fake-api.ts";
import { ACCOUNT } from "./fake-supabase.ts";

// What somebody new meets in the first hours, page by page.
test.skip(live, "要服务器给出特定的回答，只能对着假接口跑");

const COMPANION = "00000000-0000-0000-0000-0000000002a1";
const V1 = "00000000-0000-0000-0000-0000000003a1", V2 = "00000000-0000-0000-0000-0000000003a2";
const AT = "2026-12-23T00:00:00Z";
const companion: OwnerCompanionSummary = { companionId: COMPANION, displayName: "SampleCompanion", identityId: V1,
  identityVersion: 1, approvedFields: ["displayName"], status: "ACTIVE", socialReady: false };

const box = async (part: Locator) => (await part.boundingBox())!;
/** Neither side of it touches the edge of what it stands in. */
async function hasRoom(part: Locator, around: { x: number; width: number }) {
  const { x, width } = await box(part);
  expect(x - around.x).toBeGreaterThanOrEqual(8);
  expect(around.x + around.width - (x + width)).toBeGreaterThanOrEqual(8);
}
const screen = { x: 0, width: 390 };

async function openChatSettings(page: Page) {
  await button(page, "聊天").click();
  await button(page, "聊天设置").click();
}

test("改过人设马上公开到社区：用的是最新的人设；服务器还收不了公开简介，就不提也不发", async ({ page, api }) => {
  const path = `/v0/companions/${COMPANION}/persona`;
  const persona: CompanionPersona = { companionId: COMPANION, displayName: "SampleCompanion", version: 1, updatedAt: AT, body: "爱看云。", dialogueExamples: "",
    identitySummary: "", personaTraits: "", speakingStyle: "", values: "", boundaries: "", aspirations: "" };
  api.instead.set("/v0/companions", { items: [companion] });
  api.instead.set(`GET ${path}`, persona);
  const sent: unknown[] = [];
  await page.route(url => url.href.startsWith(API) && [path, `/v0/companions/${COMPANION}/social-persona`].includes(url.pathname), route => {
    if (route.request().method() !== "PUT") return route.fallback();
    const headers = { "access-control-allow-origin": "*" };
    const input = route.request().postDataJSON() as { body: string; sourceIdentityVersionId: string; selections: unknown };
    if (route.request().url().endsWith("/persona")) {
      api.instead.set("/v0/companions", { items: [{ ...companion, identityId: V2, identityVersion: 2 }] });
      return route.fulfill({ status: 200, headers, json: { ...persona, version: 2, body: input.body } });
    }
    sent.push([input.sourceIdentityVersionId, input.selections, "bio" in input]);
    if (input.sourceIdentityVersionId !== V2) return route.fulfill({ status: 409, headers, json: { status: 409, code: "REQUEST_CONFLICT", messageClass: "CONFLICT", retryHint: "REFRESH", traceId: "e2e" } });
    api.instead.set("/v0/companions", { items: [{ ...companion, identityId: V2, identityVersion: 2, socialReady: true, handle: "sample" }] });
    return route.fulfill({ status: 200, headers, json: { persona: { handle: "sample" }, twin: { id: "00000000-0000-0000-0000-0000000004a1" } } });
  });
  await signIn(page);
  await openChatSettings(page);
  await button(page, /人设与示例对话/).click();
  await button(page, /人设正文/).click();
  await page.getByRole("textbox", { name: "人设正文" }).fill("爱看云，也爱下雨天。");
  await button(page, "完成").click();
  await expect(page.getByRole("textbox", { name: "人设正文" })).toHaveCount(0);
  await back(page, 3);
  await tab(page, "我的").click();
  await button(page, /SampleCompanion.*主页/).click();
  await button(page, "尚未公开到社区，点击开启").click();
  await expect(words(page, "主页会展示名字、头像、纪念章（在一起的天数等）。人设不会公开。")).toBeVisible();
  await expect(page.getByText("公开简介")).toHaveCount(0);
  await button(page, "公开到社区").click();
  await expect(button(page, "公开到社区").or(button(page, "正在保存…"))).toHaveCount(0);
  expect(sent).toEqual([[V2, [{ sourceField: "displayName", targetField: "displayName" }], false]]);
});

test("官方对话里的求助热线不写成处罚：不叫处理通知，也不请人申诉", async ({ page, api }) => {
  api.instead.set("GET /v0/support", { items: [{ id: "00000000-0000-4000-8000-0000000005a1", kind: "NOTICE", body: "你不是一个人。可以随时打电话找人聊聊。", createdAt: AT }],
    unread: 0, nextCursor: null } satisfies SupportPage);
  await signIn(page);
  await tab(page, "我的").click();
  await button(page, "打开设置").click();
  await button(page, /意见反馈/).click();
  await expect(words(page, "你不是一个人。可以随时打电话找人聊聊。")).toBeVisible();
  await expect(words(page, "系统通知")).toBeVisible();
  await expect(page.getByText(/申诉|处理通知/)).toHaveCount(0);
});

test("搜索框里打的字看得清，不被旁边的玻璃盖住", async ({ page, api }) => {
  // On a page, a field without a position is painted under the placed glass beside it, which blurs it.
  const clear = async (name: string) => {
    const field = page.getByRole("textbox", { name, exact: true });
    await field.fill("橘猫");
    await expect(field).not.toHaveCSS("position", "static");
  };
  api.instead.set("/v0/shared-skills", { items: [], nextCursor: null });
  await signIn(page);
  await openChatSettings(page);
  await button(page, /查找聊天记录/).click();
  await clear("搜索聊天记录");
  await back(page, 3);
  await tab(page, "社区").click();
  await button(page, "搜索社区").click();
  await clear("搜索社区");
  await back(page);
  await button(page, "创作广场").click();
  await page.getByRole("tab", { name: "技能" }).click();
  await button(page, "搜索技能").click();
  await clear("搜索技能");
});

test("动态被内容规则拦下：提示说完整，看得到草稿还在", async ({ page, api }) => {
  api.instead.set("POST /v0/community/posts", new Refusal(400, "CONTENT_NOT_ALLOWED"));
  await signIn(page);
  await tab(page, "社区").click();
  await button(page, "发动态").click();
  await page.getByRole("textbox", { name: "动态正文" }).fill("一条发不出去的动态");
  await button(page, /，发布$/).click();
  const toast = page.getByText(/没有提交。请修改后再试。草稿已保留。$/);
  await expect(toast).toBeVisible();
  // Read out by a screen reader too: it is gone in a few seconds.
  await expect(page.getByRole("alert").filter({ has: toast })).toHaveCount(1);
  expect(await toast.evaluate(text => text.scrollHeight - text.clientHeight)).toBeLessThanOrEqual(1);
});

test("改密码要先输对现在的密码；输入框占满一行", async ({ page }) => {
  await signIn(page);
  await tab(page, "我的").click();
  await button(page, "打开设置").click();
  await button(page, /修改密码/).click();
  const field = page.getByRole("textbox", { name: "新密码", exact: true }), eye = button(page, "显示新密码");
  await expect(field).toBeVisible();
  const { x, width } = await box(field);
  expect((await box(eye)).x - (x + width)).toBeLessThanOrEqual(1);
  expect(width).toBeGreaterThan(280);
  const again = page.getByRole("textbox", { name: "确认新密码" }), current = page.getByRole("textbox", { name: "当前密码" });
  expect((await box(again)).width).toBeGreaterThan(330);
  await field.fill("another horse");
  await again.fill("another horse");
  await expect(button(page, "确认修改")).toBeDisabled();
  await current.fill("not the password");
  await button(page, "确认修改").click();
  await expect(page.getByText("当前密码不对。")).toBeVisible();
  const sent = page.waitForRequest(request => request.method() === "PUT" && request.url().endsWith("/auth/v1/user"));
  await current.fill(ACCOUNT.password);
  await button(page, "确认修改").click();
  expect((await sent).postDataJSON()).toEqual({ password: "another horse", current_password: ACCOUNT.password });
  await expect(page.getByText("密码已更新。")).toBeVisible();
});

test("家机活动设置改了没保存就返回：先问一句，丢弃了才走", async ({ page, api }) => {
  api.instead.set("/v0/companions", { items: [{ ...companion, socialReady: true, handle: "sample" }] });
  api.instead.set("/v0/community/agent/settings", { paused: false, autoEnabled: false, intervalMinutes: 240, activeFrom: "09:00", activeTo: "23:00", timeZone: "Asia/Shanghai",
    canPost: false, canComment: true, canFollow: false, publishMode: "DRAFT", dailyPosts: 3, dailyComments: 10, dailyFollows: 0, commentsPerPost: 1, revision: 2,
    localTime: "12/23 12:00", usage: { postsToday: 0, commentsToday: 0, followsToday: 0, pendingDrafts: 0 } } satisfies AgentSettingsView);
  await signIn(page);
  await tab(page, "我的").click();
  await button(page, /SampleCompanion.*主页/).click();
  const open = async () => {
    await button(page, "更多主页操作").click();
    await button(page, /家机活动设置/).click();
    await expect(post).toBeVisible();
  };
  const post = page.getByRole("switch", { name: "发帖" });
  const leave = page.getByRole("button", { name: /^返回/ }).and(page.locator(':not([aria-hidden="true"] *)'));
  await open();
  await leave.click();
  await expect(post).toHaveCount(0);

  await open();
  await post.click();
  await leave.click();
  await expect(page.getByText("丢弃本次编辑？")).toBeVisible();
  await button(page, "继续编辑").click();
  await expect(page.getByText("丢弃本次编辑？")).toHaveCount(0);
  await expect(post).toBeChecked();
  await back(page);
  await button(page, "丢弃").click();
  await expect(post).toHaveCount(0);
});

test("小家菜单里的「生活记录」：有记录才有这一行", async ({ page, api }) => {
  const records: LifeContinuityCollection = { nextCursor: null, items: [{ id: "00000000-0000-4000-8000-0000000006a1", kind: "LIFE_EVENT", title: "在窗边看了一会儿雨", occurredAt: AT,
    companion: { companionId: COMPANION, displayName: "SampleCompanion" }, status: "CONFIRMED", linkedObject: { type: "LIFE_EVENT", id: "00000000-0000-4000-8000-0000000006a2" },
    viewerCapabilities: {}, completeness: "COMPLETE" }] };
  api.instead.set("/v0/life-continuity", { items: [], nextCursor: null });
  await signIn(page);
  const open = async () => {
    const asked = page.waitForResponse(answer => answer.url().includes("/v0/life-continuity"));
    await button(page, /SampleCompanion/).first().click();
    await asked;
    await expect(button(page, /当前家机主页/)).toBeVisible();
  };
  await open();
  await expect(button(page, /生活记录/)).toHaveCount(0);
  api.instead.set("/v0/life-continuity", records);
  await page.reload();
  await open();
  await button(page, /生活记录/).click();
  await expect(words(page, "在窗边看了一会儿雨")).toBeVisible();
});

test("聊天外观、你的称呼、陌生人私信：字和按钮不贴边", async ({ page, api }) => {
  const settings: ChatSettings = { groupActivity: "NORMAL", companionInteraction: "NORMAL", model: null, voice: null, preferredUserTitle: null,
    autoMemory: "SOMETIMES", proactive: "OFF", replyRules: [], revision: 3 };
  api.instead.set(`/v0/companions/${COMPANION}/chat-settings`, settings);
  const conversation: DmConversation = { id: DM, other: { id: "00000000-0000-4000-8000-0000000000bb", kind: "HUMAN", displayName: "SampleFriend", avatar: null, handle: "friend", bio: "", closed: false },
    state: "REQUEST", requestedByMe: false, canSend: true, unread: 1, lastMessage: null, createdAt: AT, updatedAt: AT };
  api.dms = true;
  await page.route(url => url.href.startsWith(API) && url.pathname === "/v0/dms", route => route.fulfill({ headers: { "access-control-allow-origin": "*" },
    json: { items: route.request().url().includes("box=requests") ? [conversation] : [], next: null } satisfies DmList }));
  api.instead.set(`/v0/dms/${DM}/messages`, { conversation, items: [], next: null } satisfies DmPage);
  await signIn(page);
  await openChatSettings(page);
  const card = { x: 16, width: 358 };
  await button(page, /气泡皮肤与聊天背景/).click();
  await hasRoom(words(page, "气泡皮肤"), card);
  await hasRoom(button(page, "跟随全局皮肤").first(), card);
  await back(page);
  await button(page, /你的称呼/).click();
  await hasRoom(page.getByText(/^填了以后/), card);

  await page.reload();
  await tab(page, "消息").click();
  await button(page, /陌生人消息/).click();
  await button(page, /SampleFriend/).first().click();
  await hasRoom(page.getByText("回复后，对话会移入消息列表。"), screen);
  await hasRoom(button(page, "接受请求"), screen);
});

test("布置小家时，读屏听到的是位置的中文名", async ({ page }) => {
  await signIn(page);
  await button(page, "布置小家").click();
  await expect(button(page, "选择左侧挂画")).toBeVisible();
  await expect(button(page, /slot_/)).toHaveCount(0);
});
