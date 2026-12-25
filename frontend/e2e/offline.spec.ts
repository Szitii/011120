import type { Page } from "@playwright/test";
import type { Chat, ChatPage, PlatformFeatures } from "../../contracts/chat.ts";
import type { OwnerCompanionCollection } from "../src/contracts.ts";
import { back, button, expect, expected, goOffline, live, signIn, tab, test, words } from "./app.ts";
import { CHAT } from "./fake-api.ts";

// The network goes away, or the server does. What the phone has is still there, and the app comes back by itself.
test.skip(live, "要断开网络和让服务器出错，只能对着假接口跑");

const LOST = /net::ERR_INTERNET_DISCONNECTED/;
/** Longer than the longest pause between two tries. */
const BACK = { timeout: 20_000 };
const shown = (page: Page, visible: boolean) => page.evaluate(async state => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
  // Until the app has taken notice: away and back between two drawings, it was never away.
  await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 100)));
}, visible ? "visible" : "hidden");
/** The sign-in this browser keeps, as it is after some hours. */
const expire = (page: Page) => page.evaluate(() => {
  const key = Object.keys(localStorage).find(name => name.startsWith("companion-auth-"))!;
  localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)!), expires_at: 1 }));
});

for (const [when, hours] of [["刚离开不久", false], ["隔了几个小时", true]] as const) {
  test(`没有网络时打开（${when}）：上次的小家和聊天记录都在，网络回来自己更新`, async ({ page, api, problems }) => {
    test.setTimeout(60_000);
    await signIn(page);
    await button(page, "聊天").click();
    await page.getByTestId("chat-composer").fill("没网也想看到这句");
    await button(page, "发送消息").click();
    await expect(words(page, "收到：「没网也想看到这句」")).toBeVisible();
    await expect.poll(() => page.evaluate(() => Object.entries(localStorage).some(([key, value]) =>
      key.startsWith("companion:offline:chat:") && value.includes("收到：「没网也想看到这句」")))).toBe(true);

    if (hours) await expire(page);
    const online = await goOffline(page);
    api.asked.length = 0;
    await page.reload();
    await expect(tab(page, "小家")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("heading", { name: "欢迎回来" })).toHaveCount(0);
    await button(page, "聊天").click();
    await expect(words(page, "收到：「没网也想看到这句」")).toBeVisible();

    const { items } = await page.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find(key => key.startsWith("companion:last-identity:"))!)!).companions) as OwnerCompanionCollection;
    api.instead.set("GET /v0/companions", { items: [{ ...items[0], displayName: "改了名的家机" }] });
    await online();
    await back(page);
    await expect(page.getByText("改了名的家机").first()).toBeVisible({ timeout: 30_000 });
    // The pages that found no network a moment ago have read again, and nobody pressed anything.
    await tab(page, "社区").click();
    await expect(words(page, "还没有动态。")).toBeVisible();
    await expect(button(page, "重试加载社区")).toHaveCount(0);
    await tab(page, "我的").click();
    await expect(words(page, "粉丝")).toBeVisible();
    await expect(button(page, "重试读取社区资料")).toHaveCount(0);
    expect(api.asked).toContain("GET /v0/owner/birth-date");
    expected(problems, LOST);
  });
}

test("没有网络时打开，存着的名单里少了选中的那位：不改掉选择", async ({ page, problems }) => {
  await signIn(page);
  await expect(button(page, "聊天")).toBeVisible();
  const chosen = () => page.evaluate(() => Object.entries(localStorage).find(([key]) => key.startsWith("companion:home-selected:"))?.[1]);
  await expect.poll(chosen).toBeTruthy();
  const before = await chosen();
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find(name => name.startsWith("companion:last-identity:"))!, kept = JSON.parse(localStorage.getItem(key)!);
    localStorage.setItem(key, JSON.stringify({ ...kept, companions: { items: [{ ...kept.companions.items[0], companionId: "00000000-0000-0000-0000-0000000000ff", displayName: "另一位" }] } }));
  });
  await goOffline(page);
  await page.reload();
  await expect(page.getByText("另一位").first()).toBeVisible();
  expect(await chosen()).toBe(before);
  expected(problems, LOST);
});

test("打开 App 只读一次自己的资料；切走马上回来，昵称和生日不再重读", async ({ page, api }) => {
  const asked = (path: string) => api.asked.filter(item => item === `GET ${path}`).length;
  // As long under way as on a phone: the pages that need it are drawn one after the other.
  let answer = () => {};
  api.late.set("GET /v0/community/profile", new Promise<void>(resolve => { answer = resolve; }));
  await signIn(page);
  await tab(page, "社区").click();
  await expect(button(page, "发动态")).toBeVisible();
  await expect.poll(() => asked("/v0/community/feed")).toBeGreaterThan(0);
  const arrived = page.waitForResponse(response => response.url().includes("/v0/community/profile"));
  answer();
  await (await arrived).finished();
  await expect.poll(() => asked("/v0/owner/birth-date")).toBe(1);
  // What has not been taken in by the time the app goes away is asked for again, and rightly so.
  await page.waitForTimeout(300);
  expect(asked("/v0/community/profile")).toBe(1);
  const features = asked("/v0/features");
  await shown(page, false);
  await shown(page, true);
  await expect.poll(() => asked("/v0/features")).toBeGreaterThan(features);
  await page.waitForTimeout(500);
  expect([asked("/v0/community/profile"), asked("/v0/owner/birth-date")]).toEqual([1, 1]);
});

test("第一次打开就碰上服务器重启：有重试，不点它也会自己进去", async ({ page, api }) => {
  api.instead.set("/v0/identity-context", 502);
  await signIn(page, page.getByText("服务暂时不可用，请稍后再试。"));
  await expect(button(page, "重试")).toBeVisible();
  api.instead.clear();
  await expect(tab(page, "小家")).toBeVisible(BACK);
});

test("家机名单没读到：小家说明原因，过一会儿自己读到", async ({ page, api }) => {
  api.instead.set("GET /v0/companions", 502);
  await signIn(page);
  await tab(page, "小家").click();
  await expect(words(page, "服务暂时不可用，请稍后再试。")).toBeVisible();
  api.instead.clear();
  await expect(button(page, "聊天")).toBeVisible(BACK);
});

test("功能开关第一次没读到：私信过一会儿自己出现，不用重新打开", async ({ page, api }) => {
  api.dms = true;
  api.instead.set("GET /v0/features", 503);
  await signIn(page);
  await tab(page, "消息").click();
  await expect(page.getByRole("heading", { name: "消息" })).toBeVisible();
  await expect(button(page, /SampleFriend/)).toHaveCount(0);
  api.instead.clear();
  await expect(button(page, /SampleFriend/).first()).toBeVisible(BACK);
});

test("群里写到一半切走再回来，开关没读到：输入框、写的字和光标都在", async ({ page, api }) => {
  const switches: PlatformFeatures = { groupChatCreate: true, groupChatSend: true, connections: false, version: "0.10.0" };
  const chat: Chat = { id: CHAT, title: "周末去哪", direct: false, lastMessage: null, unreadCount: 0, readUpTo: null, typing: [], recording: [], replying: false,
    activeAt: "2026-12-23T04:00:00.000Z", members: ["a1", "b1"].map(id => ({ companionId: `00000000-0000-0000-0000-0000000002${id}`, displayName: `家机${id}`, avatar: null })) };
  api.instead.set("GET /v0/features", switches);
  api.instead.set("GET /v0/chats", { items: [chat] });
  api.instead.set(`GET /v0/chats/${CHAT}`, { chat, items: [], nextCursor: null } satisfies ChatPage);
  await signIn(page);
  await tab(page, "消息").click();
  await button(page, /周末去哪/).first().click();
  const composer = page.getByTestId("chat-composer");
  await composer.fill("写到一半");
  await expect(composer).toBeFocused();
  await shown(page, false);
  await expect(composer).toBeFocused();
  const asked = () => api.asked.filter(item => item === "GET /v0/features").length, before = asked();
  api.instead.set("GET /v0/features", 503);
  await shown(page, true);
  await expect.poll(asked).toBeGreaterThan(before);
  await expect(composer).toBeFocused();
  await expect(composer).toHaveValue("写到一半");
  await expect(page.getByText(/无法确认功能状态/)).toHaveCount(0);
});

test("切换身份时服务器没回答：留在原来的页面，说明没切成", async ({ page, api }) => {
  await signIn(page);
  await tab(page, "我的").click();
  await button(page, "打开设置").click();
  await button(page, /切换身份/).click();
  api.instead.set("/v0/identity-context", 503);
  await page.getByRole("dialog").getByRole("radio", { name: /SampleCompanion/ }).click();
  await expect(page.getByText("切换身份失败。服务暂时不可用，请稍后再试。")).toBeVisible();
  await expect(page.getByRole("heading", { name: "设置" }).first()).toBeAttached();
  await expect(button(page, "重试")).toHaveCount(0);
});

test("没有网络时写动态：网络回来自己确认发布权限，不用再点一次", async ({ page, problems }) => {
  await signIn(page);
  await tab(page, "社区").click();
  const online = await goOffline(page);
  await button(page, "发动态").click();
  await page.getByRole("textbox", { name: "动态正文" }).fill("地铁里写的");
  await expect(page.getByText("暂时无法确认发布权限，可以继续写草稿。")).toBeVisible();
  await expect(button(page, /，发布$/)).toBeDisabled();
  await online();
  await expect(button(page, /，发布$/)).toBeEnabled(BACK);
  await expect(page.getByRole("textbox", { name: "动态正文" })).toHaveValue("地铁里写的");
  expected(problems, LOST);
});
