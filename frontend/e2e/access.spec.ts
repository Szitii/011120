import type { Page } from "@playwright/test";
import { askPage, back, button, expect, live, signIn, tab, test, words } from "./app.ts";
import { CHAT, DM, Refusal, type FakeApi } from "./fake-api.ts";
import { ACCOUNT } from "./fake-supabase.ts";

// Not let in, not yet agreed, signing out: what was not sent yet must not get lost on the way.
test.skip(live, "要让服务器拒绝，只能对着假接口跑");

const SEND = `POST /v0/chats/${CHAT}/messages`, SEND_DM = `POST /v0/dms/${DM}/messages`, READ_DM = `GET /v0/dms/${DM}/messages`;
const SAID = "这句还没发出去";
/** Whether this phone still has the words. */
const stored = (page: Page, text: string) => page.evaluate(wanted => Object.values(localStorage).some(value => value.includes(wanted)), text);

async function agree(page: Page) {
  for (const box of await page.getByRole("checkbox").all()) await box.click();
  await button(page, "同意并继续").click();
  await expect(tab(page, "小家")).toBeVisible();
}

/** An open chat in which nothing happens is read every ten seconds. */
const NEXT_READ = { timeout: 20_000 };

/** Signed in, with one message in the chat that did not get through. */
async function withUnsent(page: Page, api: FakeApi) {
  api.instead.set(SEND, 500);
  await signIn(page);
  await button(page, "聊天").click();
  await page.getByTestId("chat-composer").fill(SAID);
  await button(page, "发送消息").click();
  await expect(button(page, "处理发送失败的消息")).toBeVisible();
  await expect.poll(() => stored(page, SAID)).toBe(true);
}

/** A sheet is drawn a moment after the page. By the second tap it would be there, and take it. */
async function nothingOnTop(page: Page) {
  await button(page, "聊天").click();
  await page.getByTestId("chat-composer").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

test("聊天开着的时候服务器开始要求同意协议：没发出去的消息还在", async ({ page, api }) => {
  await withUnsent(page, api);
  // The chat's own read is the first to be refused.
  api.papers.agreed = false;
  api.instead.set(`GET /v0/chats/${CHAT}`, new Refusal(403, "LEGAL_CONSENT_REQUIRED"));
  await expect(askPage(page)).toBeVisible(NEXT_READ);
  expect(await stored(page, SAID)).toBe(true);
  api.instead.delete(`GET /v0/chats/${CHAT}`);
  await agree(page);
  await button(page, "聊天").click();
  await expect(words(page, SAID)).toBeVisible();
  await expect(button(page, "处理发送失败的消息")).toBeVisible();
});

test("会话真的没有了，待发的消息才跟着清掉", async ({ page, api }) => {
  await withUnsent(page, api);
  api.instead.set(`GET /v0/chats/${CHAT}`, 404);
  await expect.poll(() => stored(page, SAID), NEXT_READ).toBe(false);
});

test("私信也一样：读被拒绝、发被拒绝，两条没发出去的都还在", async ({ page, api }) => {
  api.dms = true;
  api.instead.set(SEND_DM, 500);
  await signIn(page);
  await tab(page, "消息").click();
  const open = () => button(page, /SampleFriend/).first().click();
  const send = async (text: string) => {
    await page.getByRole("textbox", { name: "私信正文" }).fill(text);
    await button(page, "发送消息").click();
  };
  const failed = button(page, "处理发送失败的私信");
  await open();
  await send(SAID);
  await expect(failed).toHaveCount(1);
  api.papers.agreed = false;
  api.instead.set(READ_DM, new Refusal(403, "LEGAL_CONSENT_REQUIRED"));
  await expect(askPage(page)).toBeVisible();
  expect(await stored(page, SAID)).toBe(true);

  api.instead.delete(READ_DM);
  await agree(page);
  await tab(page, "消息").click();
  await open();
  await expect(failed).toHaveCount(1);
  // Agreed on this phone already: the app tells the server again and goes on, without asking.
  api.papers.agreed = false;
  api.instead.set(SEND_DM, new Refusal(403, "LEGAL_CONSENT_REQUIRED"));
  await send("第二句");
  await expect.poll(() => api.papers.agreed).toBe(true);
  await expect(tab(page, "小家")).toBeVisible();
  expect([await stored(page, SAID), await stored(page, "第二句")]).toEqual([true, true]);
  await tab(page, "消息").click();
  await open();
  await expect(failed).toHaveCount(2);
});

test("协议页弹出来时，正在写的话和正在发的消息都不丢，也不会变成两条", async ({ page, api }) => {
  const legal = Promise.withResolvers<void>(), sent = Promise.withResolvers<void>();
  api.papers.agreed = false;
  api.late.set("GET /v0/legal", legal.promise);
  await signIn(page);
  await button(page, "聊天").click();
  await page.getByTestId("chat-composer").fill("写到一半");
  legal.resolve();
  await button(page, "以后再说").click();
  await button(page, "聊天").click();
  await expect(page.getByTestId("chat-composer")).toHaveValue("写到一半");

  api.late.set(SEND, sent.promise);
  await page.getByTestId("chat-composer").fill(SAID);
  await button(page, "发送消息").click();
  await expect.poll(() => api.asked.includes(SEND)).toBe(true);
  api.papers.required = true;
  await expect(askPage(page)).toBeVisible();
  sent.resolve();
  await agree(page);
  await button(page, "聊天").click();
  await expect(words(page, SAID)).toHaveCount(1);
  await expect(button(page, "处理发送失败的消息")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith("companion:outbox:")).map(key => localStorage.getItem(key)).join())).not.toContain(SAID);
});

test("协议页说清楚：现在能不能先不同意", async ({ page, api }) => {
  api.papers.agreed = false;
  await signIn(page, askPage(page));
  await expect(page.getByText(/现在先不同意也能继续用/)).toBeVisible();
  api.papers.required = true;
  await page.reload();
  await expect(page.getByText(/^继续使用前，需要你阅读并同意/)).toBeVisible();
  await expect(page.getByText(/现在先不同意也能继续用/)).toHaveCount(0);
  await expect(button(page, "以后再说")).toHaveCount(0);
});

for (const [door, refusal] of [
  ["连不上时", 503],
  ["年龄页", new Refusal(403, "BIRTH_DATE_REQUIRED")],
  ["暂停使用页", new Refusal(403, "ACCOUNT_SUSPENDED")],
  ["协议页", undefined],
] as const) test(`${door}退出登录先问一句，取消就什么都不清`, async ({ page, api }) => {
  await withUnsent(page, api);
  if (refusal) api.instead.set("/v0/identity-context", refusal);
  else Object.assign(api.papers, { agreed: false, required: true });
  // With what the phone keeps of the last time, a server out of reach would not hold the app up.
  if (refusal === 503) await page.evaluate(() => { for (const key of Object.keys(localStorage)) if (key.startsWith("companion:last-identity:")) localStorage.removeItem(key); });
  await page.reload();
  await button(page, "退出登录").click();
  const question = page.getByRole("dialog").filter({ hasText: "待发消息" });
  await expect(question).toBeVisible();
  await button(page, "取消").click();
  await expect(question).toHaveCount(0);
  await expect(button(page, "退出登录")).toBeVisible();
  expect(await stored(page, SAID)).toBe(true);

  await button(page, "退出登录").click();
  await button(page, "确认退出").click();
  await expect(page.getByRole("heading", { name: "欢迎回来" })).toBeVisible();
  await expect(page.getByText(/待发消息、草稿和缓存已清除/)).toBeVisible();
  expect(await stored(page, SAID)).toBe(false);

  api.instead.clear();
  api.papers.agreed = true;
  await signIn(page);
  await nothingOnTop(page);
});

test("用到一半账号被停用：换成说明页，写着原因；恢复后点重新检查就回来", async ({ page, api }) => {
  await signIn(page);
  await button(page, "聊天").click();
  await expect(page.getByTestId("chat-composer")).toBeVisible();
  api.suspended = "多次发布广告";
  await expect(page.getByRole("heading", { name: "你的账号已被暂停使用" })).toBeVisible();
  await expect(page.getByText("原因：多次发布广告")).toBeVisible();
  await expect(page.getByTestId("chat-composer")).toHaveCount(0);
  await button(page, "重新检查").click();
  await expect(page.getByText("原因：多次发布广告")).toBeVisible();
  api.suspended = undefined;
  await button(page, "重新检查").click();
  await expect(page.getByTestId("chat-composer")).toBeVisible();
});

test("问要不要退出时登录自己过期了：问题跟着消失，重新登录后不再冒出来", async ({ page, api }) => {
  const read = Promise.withResolvers<void>();
  api.instead.set("/v0/identity-context", new Refusal(403, "ACCOUNT_SUSPENDED"));
  api.instead.set("/v0/support", new Refusal(401, "INVALID_TOKEN"));
  api.late.set("GET /v0/support", read.promise);
  await signIn(page, button(page, "退出登录"));
  await button(page, "退出登录").click();
  await expect(button(page, "确认退出")).toBeVisible();
  read.resolve();
  await expect(page.getByText("登录已过期，请重新登录。")).toBeVisible();
  api.instead.clear();
  await signIn(page);
  await nothingOnTop(page);
});

test("协议页里的官方对话，浏览器的返回键回到协议页，不离开 App", async ({ page, api }) => {
  Object.assign(api.papers, { agreed: false, required: true });
  await page.goto("about:blank");
  await signIn(page, askPage(page));
  await button(page, /联系官方支持/).click();
  await expect(page.getByRole("heading", { name: "官方对话" }).first()).toBeVisible();
  await back(page);
  await expect(askPage(page)).toBeVisible();
  await back(page);
  await expect(page).toHaveURL("about:blank");
});

test("新用户不同意协议、直接注销：告诉他内容还留着，不说手机上有东西没清掉", async ({ page, api }) => {
  Object.assign(api.papers, { agreed: false, required: true });
  await signIn(page, askPage(page));
  await button(page, "注销账号").click();
  await expect(page.getByText(/其他手机上的以后也打不开/)).toBeVisible();
  await page.getByRole("textbox", { name: "当前账号的登录密码" }).fill(ACCOUNT.password);
  await button(page, "确认注销账号").click();
  await expect(page.getByText(/账号已注销。.*不会自动删除/)).toBeVisible();
  await expect(page.getByText(/没能清除/)).toHaveCount(0);
});

test("账号在别的手机上注销了：回到登录页，写明内容还留着，这台手机上的也清掉", async ({ page, api }) => {
  await withUnsent(page, api);
  api.instead.set("/v0/identity-context", new Refusal(403, "FORBIDDEN"));
  api.instead.set("/v0/account/standing", 503);
  await page.reload();
  await expect(page.getByText("当前身份没有权限。")).toBeVisible();
  expect(await stored(page, SAID)).toBe(true);

  api.instead.set("/v0/account/standing", { status: "CLOSED", since: "2026-12-23T04:00:00.000Z" });
  await page.reload();
  await expect(page.getByRole("heading", { name: "欢迎回来" })).toBeVisible();
  await expect(page.getByText(/账号已注销。.*不会自动删除/)).toBeVisible();
  await expect(page.getByText(/没能清除|停止推送/)).toHaveCount(0);
  expect(await stored(page, SAID)).toBe(false);
});
