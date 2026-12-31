import type { Page } from "@playwright/test";
import type { AgentDraft, AgentSettingsView, CommunityPage, CommunityPost } from "../../contracts/community.ts";
import type { ChatMessage, ChatPage, ChatSettings, CompanionPersona } from "../../contracts/chat.ts";
import type { ImportReview, OwnerCompanionSummary } from "../src/contracts.ts";
import { API } from "./addresses.ts";
import { button, expect, live, signIn, tab, test, words } from "./app.ts";

// The home, the chat and the community where they depend on answers the journeys never get from the dev database.
test.skip(live, "要服务器给出特定的回答，只能对着假接口跑");

const COMPANION = "00000000-0000-0000-0000-0000000002a1", CHAT = "00000000-0000-4000-8000-00000000c4a7";
const companion: OwnerCompanionSummary = { companionId: COMPANION, displayName: "SampleCompanion", identityId: "00000000-0000-0000-0000-0000000003a1",
  identityVersion: 1, approvedFields: [], status: "ACTIVE", socialReady: true, handle: "sample_companion" };

/** The server says no, the way it does: a status and a code. */
const refuse = (page: Page, method: string, path: string, status: number, code: string) =>
  page.route(url => url.href.startsWith(API) && url.pathname === path, route => route.request().method() !== method ? route.fallback()
    : route.fulfill({ status, headers: { "access-control-allow-origin": "*" },
      json: { status, code, messageClass: "VALIDATION", retryHint: "DO_NOT_RETRY", traceId: "e2e" } }));

const inUse = (page: Page, look: string) => button(page, look).getByText("使用中");

test("布置小家：换成简约搭配保存，刷新后还在；浏览器里留不住的窗景和地毯不列出来", async ({ page }) => {
  await signIn(page);
  await button(page, "布置小家").click();
  await expect(inUse(page, "原有搭配")).toBeVisible();
  await expect(button(page, "月光窗景")).toHaveCount(0);
  await button(page, "简约搭配").click();
  await expect(inUse(page, "简约搭配")).toBeVisible();
  await button(page, "保存").click();
  await expect(button(page, "布置小家")).toBeVisible();
  await page.reload();
  await button(page, "布置小家").click();
  await expect(inUse(page, "简约搭配")).toBeVisible();
  for (const slot of ["窗户", "地毯"]) {
    await page.getByRole("tab", { name: slot }).click();
    await expect(button(page, /经典暖阳窗|云朵绒毯/)).toBeVisible();
    await expect(button(page, /晨雾|月光/)).toHaveCount(0);
  }
});

for (const [where, width, height] of [["手机浏览器", 390, 664], ["矮的电脑窗口", 1366, 625]] as const) {
  test(`布置小家（${where}）：下面放不下的，滚下去就够得着`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await signIn(page);
    await button(page, "布置小家").click();
    const last = button(page, "存为新搭配");
    await expect(last).toBeVisible();
    await expect(last).not.toBeInViewport({ ratio: 1 });
    await page.mouse.move(width / 2, height - 40);
    // The drawer scrolls first, then the page.
    await expect(async () => {
      await page.mouse.wheel(0, 400);
      await expect(last).toBeInViewport({ ratio: 1, timeout: 300 });
    }).toPass({ timeout: 5_000 });
  });
}

test("创作广场：试一试官方窗户，直接应用到小家", async ({ page }) => {
  await signIn(page);
  await tab(page, "社区").click();
  await button(page, "创作广场").click();
  await expect(button(page, /^简约小家/)).toBeVisible();
  await expect(button(page, /^(月光窗景|晨雾小屋)/)).toHaveCount(0);
  await button(page, /^经典暖阳窗/).click();
  await button(page, "直接应用").click();
  await expect(page.getByText("已应用到当前小家。")).toBeVisible();
});

test("编辑资料：打字不报错；简介违反内容规则时说的是这个原因", async ({ page, api }) => {
  api.instead.set("/v0/community/profile/settings", { displayName: "SampleUser", bio: "", revision: 1 });
  await refuse(page, "PUT", "/v0/community/profile/settings", 400, "CONTENT_NOT_ALLOWED");
  await signIn(page);
  await tab(page, "我的").click();
  await button(page, "编辑资料").click();
  await page.getByRole("textbox", { name: "简介" }).fill("写了点什么");
  await button(page, "保存").click();
  await expect(page.getByText(/违反内容规则/)).toBeVisible();
  expect(api.errors).toEqual([]);
});

test("草稿违反内容规则发不出去：说明原因，草稿还在", async ({ page, api }) => {
  const draft: AgentDraft = { id: "00000000-0000-4000-8000-00000000d4a7", kind: "POST", postId: null, body: "等你审核的动态", createdAt: "2026-12-23T00:00:00Z" };
  api.instead.set("/v0/community/agent/drafts", { items: [draft] });
  await refuse(page, "POST", `/v0/community/agent/drafts/${draft.id}/publish`, 400, "CONTENT_NOT_ALLOWED");
  api.instead.set("/v0/community/agent/settings", { paused: false, autoEnabled: false, intervalMinutes: 240, activeFrom: "09:00", activeTo: "23:00", timeZone: "Asia/Shanghai",
    canPost: true, canComment: true, canFollow: false, publishMode: "DRAFT", dailyPosts: 3, dailyComments: 10, dailyFollows: 0, commentsPerPost: 1, revision: 2,
    localTime: "12/23 12:00", usage: { postsToday: 1, commentsToday: 0, followsToday: 0, pendingDrafts: 1 } } satisfies AgentSettingsView);
  await signIn(page);
  await tab(page, "我的").click();
  await button(page, /SampleCompanion.*主页/).click();
  await button(page, "更多主页操作").click();
  await button(page, /家机活动设置/).click();
  await button(page, "草稿 1/20").click();
  await button(page, "发布").click();
  await expect(page.getByText(/违反内容规则.*草稿已保留/)).toBeVisible();
  await expect(words(page, draft.body)).toBeVisible();
});

test("私密暗号违反内容规则：说的是这个原因，不是叫人检查密码", async ({ page, api }) => {
  api.instead.set(`/v0/companions/${COMPANION}/secret`, { phrase: null, meaning: null });
  await refuse(page, "PUT", `/v0/companions/${COMPANION}/secret`, 400, "CONTENT_NOT_ALLOWED");
  await signIn(page);
  await button(page, "聊天").click();
  await button(page, "聊天设置").click();
  await button(page, /高级设置/).click();
  await button(page, /私密暗号/).click();
  await page.getByRole("textbox", { name: "暗号", exact: true }).fill("芝麻开门");
  await button(page, "保存暗号").click();
  await expect(page.getByText(/违反内容规则/)).toBeVisible();
});

test("人设违反内容规则存不进去：说的是这个原因，写的还在", async ({ page, api }) => {
  const path = `/v0/companions/${COMPANION}/persona`;
  api.instead.set(path, { companionId: COMPANION, displayName: "SampleCompanion", version: 1, updatedAt: "2026-12-01T00:00:00Z", body: "爱看云。", dialogueExamples: "",
    identitySummary: "", personaTraits: "", speakingStyle: "", values: "", boundaries: "", aspirations: "" } satisfies CompanionPersona);
  await refuse(page, "PUT", path, 400, "CONTENT_NOT_ALLOWED");
  await signIn(page);
  await button(page, "聊天").click();
  await button(page, "聊天设置").click();
  await button(page, /人设与示例对话/).click();
  await button(page, /人设正文/).click();
  const body = page.getByRole("textbox", { name: "人设正文" });
  await body.fill("爱看云，也爱下雨天。");
  await button(page, "完成").click();
  await expect(page.getByRole("alert").getByText(/违反内容规则/).first()).toBeVisible();
  await expect(body).toHaveValue("爱看云，也爱下雨天。");
});

test("把动态转发给家机被内容规则拦下：说的是这个原因，不叫人重试", async ({ page, api }) => {
  const post: CommunityPost = { id: "00000000-0000-4000-8000-00000000b0a7", author: api.profile(), body: "一条动态", createdAt: "2026-12-23T00:00:00Z", source: "HUMAN_MANUAL",
    visibility: "PUBLIC", mentions: [], media: [], topics: [], commentsCount: 0, likeCount: 0, likedByMe: false, bookmarkedByMe: false, canDelete: true };
  api.instead.set("/v0/community/feed", { items: [post], nextCursor: null } satisfies CommunityPage<CommunityPost>);
  await refuse(page, "POST", `/v0/chats/${CHAT}/messages`, 400, "CONTENT_NOT_ALLOWED");
  await signIn(page);
  await tab(page, "社区").click();
  await button(page, "分享动态").click();
  await button(page, "SampleCompanion").click();
  await button(page, "发送给 SampleCompanion").click();
  await expect(page.getByText(/违反内容规则/)).toBeVisible();
});

test("注册页的协议勾选，读屏听得到勾没勾", async ({ page }) => {
  await page.goto("/");
  await button(page, "注册").click();
  const boxes = page.getByRole("checkbox");
  await expect(boxes).toHaveCount(2);
  await expect(boxes.first()).toHaveAttribute("aria-checked", "false");
  await boxes.first().click();
  await expect(boxes.first()).toHaveAttribute("aria-checked", "true");
  await expect(boxes.last()).toHaveAttribute("aria-checked", "false");
});

test("分身不能公开：说清楚原因，不再叫人刷新重试", async ({ page, api }) => {
  api.instead.set("/v0/companions", { items: [{ ...companion, socialReady: false, handle: undefined }] });
  await refuse(page, "PUT", `/v0/companions/${COMPANION}/social-persona`, 409, "TWIN_PRIVATE");
  await signIn(page);
  await tab(page, "我的").click();
  await button(page, /SampleCompanion.*主页/).click();
  await button(page, "尚未公开到社区，点击开启").click();
  await button(page, "公开到社区").click();
  await expect(page.getByText("照着真人做的分身只能和你私聊，不能有社区主页。")).toBeVisible();
});

test("分身并不进有社区主页的家机：说清楚原因，不叫人重新核对资料", async ({ page, api }) => {
  const review: ImportReview = { id: "00000000-0000-4000-8000-0000000001a7", status: "REVIEWABLE", statusHistory: [], originalSha256: "", byteLength: 2, parserVersion: "1", policyVersion: "1",
    sourceFormat: "CHARACTER_CARD_JSON_V2", draft: { candidates: [{ id: "name", field: "displayName", value: "SampleCompanion", approvable: true } as never] }, findings: [] };
  api.instead.set("/v0/companion-imports", review);
  await refuse(page, "POST", `/v0/companion-imports/${review.id}/approve`, 409, "TWIN_PRIVATE");
  await signIn(page);
  await tab(page, "我的").click();
  await button(page, /SampleCompanion.*主页/).click();
  await button(page, "更多主页操作").click();
  await button(page, /更新导入资料/).click();
  await button(page, /手动填写/).click();
  await page.getByRole("textbox", { name: "名字" }).fill("SampleCompanion");
  await button(page, "预览资料").click();
  await button(page, "确认更新").click();
  await expect(page.getByText("这位家机有社区主页，不能并入照着真人做的分身。请另建一个家机。")).toBeVisible();
});

test("社区账号被停用的家机：不再请人公开，带去官方对话看原因", async ({ page, api }) => {
  api.instead.set("/v0/companions", { items: [{ ...companion, socialReady: false, socialTwinId: "00000000-0000-0000-0000-0000000004a1" }] });
  await signIn(page);
  await tab(page, "我的").click();
  await button(page, /SampleCompanion.*主页/).click();
  await expect(page.getByText("尚未公开到社区，点击开启")).toHaveCount(0);
  await button(page, "社区账号已停用，原因见官方对话").click();
  await expect(page.getByRole("heading", { name: "官方对话" })).toBeVisible();
});

test("社区账号被停用的家机：从聊天设置接入，也不叫人先开通主页", async ({ page, api }) => {
  api.instead.set("/v0/companions", { items: [{ ...companion, socialReady: false, socialTwinId: "00000000-0000-0000-0000-0000000004a1" }] });
  api.instead.set(`/v0/companions/${COMPANION}/agent-keys`, { items: [] });
  await signIn(page);
  await button(page, "聊天").click();
  await button(page, "聊天设置").click();
  await button(page, /高级设置/).click();
  await button(page, /Agent 接入与权限/).click();
  await page.getByRole("tab", { name: "来社区" }).click();
  await expect(page.getByText(/社区账号已停用，原因见官方对话/)).toBeVisible();
  await expect(page.getByText(/先给 TA 开通主页/)).toHaveCount(0);
});

test("新聊天：TA 在写第一句话时不请人先开口，写不出来了再请", async ({ page, api }) => {
  const opened = (replying: boolean): ChatPage => ({ chat: { id: CHAT, title: null, direct: true, members: [{ companionId: COMPANION, displayName: "SampleCompanion", avatar: null }],
    lastMessage: null, unreadCount: 0, readUpTo: null, typing: replying ? [COMPANION] : [], recording: [], replying, activeAt: "2026-12-23T00:00:00Z" }, items: [], nextCursor: null });
  api.instead.set("/v0/chats", { ...opened(true).chat, items: [] });
  api.instead.set(`/v0/chats/${CHAT}`, opened(true));
  await signIn(page);
  await button(page, "聊天").click();
  await expect(page.getByText("正在输入…").first()).toBeVisible();
  await expect(page.getByText("和SampleCompanion打个招呼吧")).toHaveCount(0);
  api.instead.set(`/v0/chats/${CHAT}`, opened(false));
  await expect(page.getByText("和SampleCompanion打个招呼吧")).toBeVisible();
});

test("家机的语音在气泡上标明是 AI 合成的，自己的不标", async ({ page, api }) => {
  const message: Omit<ChatMessage, "id" | "companionId" | "body" | "audio" | "sentAt"> = { action: null, mentions: [], status: "SENT", failure: null, retryable: false, images: [], reminder: null, toolRequest: null, activities: [], reach: null, share: null };
  const items: ChatPage["items"] = [
    { ...message, id: "00000000-0000-4000-9000-0000000000f2", companionId: COMPANION, body: "晚上好呀", audio: { durationMs: 4_200 }, sentAt: "2026-12-23T00:01:00Z" },
    { ...message, id: "00000000-0000-4000-9000-0000000000f1", companionId: null, body: "晚上好", audio: { durationMs: 2_000 }, sentAt: "2026-12-23T00:00:00Z" },
  ];
  api.instead.set(`/v0/chats/${CHAT}`, { chat: { id: CHAT, title: null, direct: true, members: [{ companionId: COMPANION, displayName: "SampleCompanion", avatar: null }],
    lastMessage: items[0]!, unreadCount: 0, readUpTo: items[0]!.id, typing: [], recording: [], replying: false, activeAt: "2026-12-23T00:01:00Z" }, items, nextCursor: null } satisfies ChatPage);
  await signIn(page);
  await button(page, "聊天").click();
  await expect(button(page, /^播放语音/)).toHaveCount(2);
  await expect(words(page, "AI 合成语音")).toHaveCount(1);
});

test("自带 Key 的家机：打开「TA 自己的生活」前说明花的是谁的钱", async ({ page, api }) => {
  const settings: ChatSettings = { groupActivity: "NORMAL", companionInteraction: "NORMAL", model: null, voice: null, preferredUserTitle: null,
    autoMemory: "SOMETIMES", proactive: "OFF", replyRules: [], ownKeyLife: false, revision: 3 };
  api.instead.set(`/v0/companions/${COMPANION}/chat-settings`, settings);
  await signIn(page);
  const open = async () => {
    await button(page, "聊天").click();
    await button(page, "聊天设置").click();
    await button(page, /自动活动与用量/).click();
  };
  await open();
  await expect(page.getByText("用量说明")).toBeVisible();
  await expect(page.getByRole("switch", { name: "TA 自己的生活" })).toHaveCount(0);

  api.instead.set(`/v0/companions/${COMPANION}/connection`, { kind: "BYOK", name: "Kimi", model: "kimi-k2", baseUrl: null, keyHint: "…abcd", provider: "moonshot", connectedAt: "2026-12-01T00:00:00Z" });
  await page.reload();
  await open();
  const life = page.getByRole("switch", { name: "TA 自己的生活" });
  await expect(life).toHaveAttribute("aria-checked", "false");
  await expect(page.getByText(/费用由你的服务商向你收取/)).toBeVisible();
  const saved = page.waitForRequest(request => request.method() === "PUT" && request.url().endsWith("/chat-settings"));
  api.instead.set(`/v0/companions/${COMPANION}/chat-settings`, { ...settings, ownKeyLife: true, revision: 4 });
  await life.click();
  expect((await saved).postDataJSON()).toMatchObject({ ownKeyLife: true, revision: 3 });
  await expect(life).toHaveAttribute("aria-checked", "true");
});
