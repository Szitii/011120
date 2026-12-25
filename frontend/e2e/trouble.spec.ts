import { back, button, expect, expected, live, openChatFromOutside, signIn, tab, test } from "./app.ts";
import { ACCOUNT } from "./fake-supabase.ts";

// What the app does when something breaks. The played API is told to break it.
test.skip(live, "要让服务器出错，只能对着假接口跑");

const DAYS = "/v0/companions/00000000-0000-0000-0000-0000000002a1/days";
/** A server that sends something else than it promised: React cannot draw an object. */
const wrong = { today: "2026-12-23", together: null, firsts: [], items: [{ id: "d", kind: "CUSTOM", title: { said: "晚安，明天见" }, date: "2026-12-25", endedOn: null, createdAt: "2026-12-01T00:00:00Z" }] };

test("一个页面坏了只换掉这一页：能重试，能回首页，问题报上去且不带内容", async ({ page, api, problems }) => {
  await signIn(page);
  await expect(button(page, "纪念日")).toBeVisible();
  api.instead.set(DAYS, wrong);
  await button(page, "纪念日").click();
  await expect(page.getByText("这一页没能显示出来")).toBeVisible();
  await expect.poll(() => api.errors.length).toBe(1);
  expect(api.errors[0]).toMatchObject({ fatal: true, platform: "WEB", screen: "important-days", appVersion: expect.stringMatching(/^\d+\.\d+\.\d+$/) });
  expect(api.errors[0]!.stack).toMatch(/\.js:\d+:\d+/);
  expect(JSON.stringify(api.errors)).not.toMatch(/晚安|localhost|someone@/);

  api.instead.delete(DAYS);
  await button(page, "重试").click();
  await expect(page.getByText("这一页没能显示出来")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "纪念日" })).toBeVisible();
  expected(problems, /React error #31/);
});

test("一个主页面坏了，别的照常用；报告里写的是坏掉的那一页", async ({ page, api, problems }) => {
  // Every main page is drawn behind the first one, before anybody opens it.
  api.instead.set("/v0/community/profile", { ...api.profile(), bio: { said: "晚安，明天见" } });
  await signIn(page);
  await expect(button(page, "聊天")).toBeVisible();
  await expect.poll(() => api.errors.map(error => error.screen)).toEqual(["my"]);
  await tab(page, "我的").click();
  await expect(page.getByText("这一页没能显示出来")).toBeVisible();
  await tab(page, "消息").click();
  await expect(page.getByRole("heading", { name: "消息" })).toBeVisible();
  api.instead.delete("/v0/community/profile");
  await page.reload();
  await tab(page, "我的").click();
  await expect(button(page, "添加家机")).toBeVisible();
  expected(problems, /React error #31/);
});

test("回到首页离开坏掉的页面，底栏一直能用", async ({ page, api, problems }) => {
  await signIn(page);
  await expect(button(page, "纪念日")).toBeVisible();
  api.instead.set(DAYS, wrong);
  await button(page, "纪念日").click();
  await expect(page.getByText("这一页没能显示出来")).toBeVisible();
  api.instead.delete(DAYS);
  await button(page, "回到首页").click();
  await expect(tab(page, "小家")).toHaveAttribute("aria-selected", "true");
  await expect(button(page, "聊天")).toBeVisible();
  await tab(page, "消息").click();
  await expect(page.getByRole("heading", { name: "消息" })).toBeVisible();
  expected(problems, /React error #31/);
});

test("整个 App 都画不出来时有一页说明，好了以后重试就回来，不用重新登录", async ({ page, api, problems }) => {
  api.instead.set("/v0/companions", { items: [null] });
  await page.goto("/");
  await page.getByRole("textbox", { name: "邮箱" }).fill(ACCOUNT.email);
  await page.getByRole("textbox", { name: "密码" }).fill(ACCOUNT.password);
  await button(page, "登录").click();
  await expect(page.getByRole("heading", { name: "家机社区遇到了问题" })).toBeVisible();
  await expect.poll(() => api.errors.length).toBe(1);
  api.instead.delete("/v0/companions");
  await button(page, "重试").click();
  await expect(button(page, "聊天")).toBeVisible();
  expected(problems, /TypeError/);
});

test("没接住的错误：服务器还没有接口时留着，下次打开再报，一样的只报一次", async ({ page, api, problems }) => {
  api.instead.set("/v0/app-errors", 404);
  await signIn(page);
  const fail = () => page.evaluate(() => { setTimeout(() => { throw new Error("nothing to show for 小满的秘密 at 13800138000"); }); });
  await fail();
  await expect.poll(() => api.asked.filter(asked => asked === "POST /v0/app-errors").length).toBe(1);
  await fail();
  await page.evaluate(() => { void Promise.reject(new Error("nobody caught this one")); });
  await expect.poll(() => problems.length).toBe(3);
  await expect(tab(page, "小家")).toBeVisible();

  api.instead.delete("/v0/app-errors");
  await page.reload();
  await expect.poll(() => api.errors.map(error => [error.fatal, error.message])).toEqual([
    [false, "Error: nothing to show for [text] at [number]"], [false, "Error: nobody caught this one"],
  ]);
  expected(problems, /nothing to show for|nobody caught this one/);
});

test("服务器说这个版本太旧：先看到更新页，可以先继续用", async ({ page, api }) => {
  api.instead.set("/v0/features", { groupChatCreate: false, groupChatSend: false, connections: false, minAppVersion: "99.0.0" });
  await signIn(page);
  await expect(page.getByText("请更新家机社区")).toBeVisible();
  await expect(button(page, "刷新页面")).toBeVisible();
  await button(page, "这次先继续用").click();
  await expect(page.getByText("请更新家机社区")).toHaveCount(0);
  await expect(button(page, "聊天")).toBeVisible();
  await page.reload();
  await expect(page.getByText("请更新家机社区")).toBeVisible();
  await back(page);
  await expect(page.getByText("请更新家机社区")).toHaveCount(0);
  await expect(button(page, "聊天")).toBeVisible();
});

test("更新页开着时从通知进了聊天：按返回先收起更新页，不动下面的页面", async ({ page, api }) => {
  api.instead.set("/v0/features", { groupChatCreate: false, groupChatSend: false, connections: false, minAppVersion: "99.0.0" });
  await signIn(page);
  await expect(page.getByText("请更新家机社区")).toBeVisible();
  await openChatFromOutside(page);
  await expect(page.getByTestId("chat-composer")).toHaveCount(1);
  await back(page);
  await expect(page.getByText("请更新家机社区")).toHaveCount(0);
  await expect(page.getByTestId("chat-composer")).toBeVisible();
});
