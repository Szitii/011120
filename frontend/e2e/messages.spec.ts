import { type Page } from "@playwright/test";
import { back, button, expect, live, signIn, tab, test, words } from "./app.ts";
import { DM, Refusal, type FakeApi } from "./fake-api.ts";

// Private messages, their list, and the conversation with the team.
test.skip(live, "本地开发库里没有第二个人可以私信");

const SEND = `POST /v0/dms/${DM}/messages`, READ = `GET /v0/dms/${DM}/messages`;
const FRIEND = "00000000-0000-4000-8000-0000000000bb";
const box = (page: Page) => page.getByRole("textbox", { name: "私信正文" });
const row = (page: Page) => button(page, /SampleFriend/);
const failed = (page: Page) => button(page, "处理发送失败的私信");

async function openDm(page: Page, api: FakeApi) {
  api.dms = true;
  await signIn(page);
  await tab(page, "消息").click();
  await row(page).click();
  await expect(box(page)).toBeVisible();
}

async function say(page: Page, text: string) {
  await box(page).fill(text);
  await button(page, "发送消息").click();
}

/** What is on the page in front, from top to bottom. */
const order = async (page: Page, texts: string[]) => {
  const places = await Promise.all(texts.map(async text => (await words(page, text).boundingBox())?.y ?? NaN));
  return texts.map((text, index) => [places[index]!, text] as const).sort((a, b) => a[0] - b[0]).map(([, text]) => text);
};

async function swipeLeft(page: Page) {
  const { x, y, width, height } = (await row(page).boundingBox())!;
  const session = await page.context().newCDPSession(page), at = y + height / 2;
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", to?: number) =>
    session.send("Input.dispatchTouchEvent", { type, touchPoints: to === undefined ? [] : [{ x: to, y: at }] });
  await touch("touchStart", x + width - 40);
  for (let to = x + width - 50; to > x + 40; to -= 20) await touch("touchMove", to);
  await touch("touchEnd");
}

test("私信输入框跟着写的字长高，发出去又回到一行", async ({ page, api }) => {
  await openDm(page, api);
  const height = async () => (await box(page).boundingBox())!.height;
  const line = await height();
  await box(page).fill("第一行\n第二行\n第三行");
  await expect.poll(height).toBeGreaterThan(line + 30);
  await button(page, "发送消息").click();
  await expect.poll(height).toBe(line);
});

test("私信发送失败：点感叹号只开一个弹窗，重新发送成功后哪里都不留第二份", async ({ page, api }) => {
  for (let index = 8; index > 0; index--) api.dm(index % 2 ? "friend" : "owner", `第 ${index} 句`, index * 60_000);
  api.instead.set(SEND, 500);
  await openDm(page, api);
  await say(page, "哈哈");
  await expect(failed(page)).toHaveCount(1);
  await expect(box(page)).toHaveValue("");
  await failed(page).click();
  await expect(page.getByText("发送未完成", { exact: true })).toHaveCount(1);
  api.instead.delete(SEND);
  await button(page, "重新发送").click();
  await expect(failed(page)).toHaveCount(0);
  await expect(words(page, "哈哈")).toHaveCount(1);
  expect(api.dmLog.filter(message => message.body === "哈哈")).toHaveLength(1);
});

test("服务器回得慢也能接着写、接着发：先看到自己的话，再按写的顺序一条条送到", async ({ page, api }) => {
  const answer = Promise.withResolvers<void>();
  api.late.set(SEND, answer.promise);
  await openDm(page, api);
  await say(page, "先写的一句");
  await expect(words(page, "先写的一句")).toBeVisible();
  await expect(words(page, "发送中")).toBeVisible();
  await expect(box(page)).toBeEditable();
  await say(page, "后写的一句");
  await expect(words(page, "等待发送")).toBeVisible();
  await box(page).fill("还在写");
  answer.resolve();
  await expect(words(page, "发送中")).toHaveCount(0);
  await expect(box(page)).toHaveValue("还在写");
  expect(api.dmLog.map(message => message.body)).toEqual(["后写的一句", "先写的一句"]);
  await expect(words(page, "先写的一句")).toHaveCount(1);
  expect(await order(page, ["后写的一句", "先写的一句"])).toEqual(["先写的一句", "后写的一句"]);
});

test("还在送的时候离开又回来：送到以后，更早的记录照样能加载", async ({ page, api }) => {
  const answer = Promise.withResolvers<void>();
  api.dm("friend", "早先的一句", 60_000);
  await openDm(page, api);
  api.late.set(SEND, answer.promise);
  await say(page, "慢慢送");
  await expect(words(page, "发送中")).toBeVisible();
  await button(page, "返回消息").click();
  await row(page).click();
  await expect(words(page, "发送中")).toBeVisible();
  api.instead.set(READ, { conversation: api.conversation(), items: api.dmLog, next: { at: "2026-12-01T00:00:00Z", id: "00000000-0000-4000-8000-0000000000d1" } });
  answer.resolve();
  await expect(words(page, "发送中")).toHaveCount(0);
  await expect(words(page, "慢慢送")).toHaveCount(1);
  await expect(button(page, "加载更多")).toBeEnabled();
});

test("手机卡住时连点两下发送，只发一条", async ({ page, api }) => {
  await openDm(page, api);
  await box(page).fill("只发一次");
  await button(page, "发送消息").evaluate((element: HTMLElement) => { element.click(); element.click(); });
  await expect(words(page, "只发一次")).toBeVisible();
  await expect(words(page, "发送中")).toHaveCount(0);
  expect(api.dmLog.map(message => message.body)).toEqual(["只发一次"]);
});

test("连着几条都没发出去：按写的先后排，后台刷新失败也不锁输入框", async ({ page, api }) => {
  api.instead.set(SEND, 500);
  await openDm(page, api);
  for (const [index, text] of ["一", "二", "三"].entries()) {
    await say(page, `第${text}句没发出去`);
    await expect(failed(page)).toHaveCount(index + 1);
  }
  expect(await order(page, ["第三句没发出去", "第一句没发出去", "第二句没发出去"])).toEqual(["第一句没发出去", "第二句没发出去", "第三句没发出去"]);
  const before = api.asked.filter(asked => asked === READ).length;
  api.instead.set(READ, 500);
  await box(page).fill("正在写");
  await expect.poll(() => api.asked.filter(asked => asked === READ).length, { timeout: 15_000 }).toBeGreaterThan(before);
  await page.waitForTimeout(300);
  await expect(box(page)).toBeEditable();
  await expect(button(page, "发送消息")).toBeEnabled();
});

test("内容规则不让发的话回到输入框里改，不盖掉后来写的", async ({ page, api }) => {
  const answer = Promise.withResolvers<void>();
  api.late.set(SEND, answer.promise);
  api.instead.set(SEND, new Refusal(422, "DM_CONTENT_BLOCKED"));
  await openDm(page, api);
  await say(page, "密码是一二三");
  await box(page).fill("另外一句");
  answer.resolve();
  await expect(box(page)).toHaveValue("另外一句\n密码是一二三");
  await expect(failed(page)).toHaveCount(0);
});

test("私信写到一半离开：回来还在，列表上写着草稿；每段话看得到时间", async ({ page, api }) => {
  api.dm("friend", "上周说的", 7 * 24 * 60 * 60_000);
  await openDm(page, api);
  await expect(page.getByText(/^\d+月\d+日 \d{2}:\d{2}$/)).toBeVisible();
  await box(page).fill("写了很久的一段话");
  await button(page, "返回消息").click();
  await expect(row(page)).toContainText("[草稿] 写了很久的一段话");
  await row(page).click();
  await expect(box(page)).toHaveValue("写了很久的一段话");
  await button(page, "发送消息").click();
  await expect(words(page, "写了很久的一段话")).toBeVisible();
  await button(page, "返回消息").click();
  await expect(row(page)).not.toContainText("草稿");
});

test("左划删除有未读的私信：那一行马上没有了，对方再写又回来", async ({ page, api }) => {
  api.dm("friend", "在吗", 2 * 60_000);
  api.dm("friend", "看看这个", 60_000);
  api.dms = true;
  await signIn(page);
  await tab(page, "消息").click();
  await expect(row(page)).toHaveAccessibleName(/2 条未读/);
  await swipeLeft(page);
  await button(page, "删除").click();
  await expect(page.getByText(/将从本机消息列表移除这段私信/)).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "删除", exact: true }).click();
  await expect(row(page)).toHaveCount(0);
  await expect.poll(() => api.asked.includes(`PUT /v0/dms/${DM}/read`)).toBe(true);
  api.dm("friend", "新的一句");
  await expect(row(page)).toBeVisible({ timeout: 15_000 });
});

test("删除里面有没发出去的话的会话：先说会一起删掉，对方再写时不带回来", async ({ page, api }) => {
  api.instead.set(SEND, 500);
  await openDm(page, api);
  await say(page, "没发出去的一句");
  await expect(failed(page)).toHaveCount(1);
  await button(page, "返回消息").click();
  await expect(row(page)).toContainText("[发送失败]");
  await row(page).click({ delay: 600 });
  await button(page, /删除会话$/).click();
  await expect(page.getByText(/没发出去的消息会一起删掉/)).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "删除", exact: true }).click();
  await expect(row(page)).toHaveCount(0);
  api.dm("friend", "新的一句");
  await expect(row(page)).toBeVisible({ timeout: 15_000 });
  await expect(row(page)).not.toContainText("发送失败");
});

test("长按菜单里也能删除会话；隐藏有未读的官方对话，先标已读再收起", async ({ page, api }) => {
  api.dm("friend", "在吗", 60_000);
  api.dms = true;
  const say = (unread: number) => {
    api.instead.set("GET /v0/support", { items: [{ id: "00000000-0000-4000-8000-0000000000f1", kind: "NOTICE", body: "系统更新了", createdAt: "2026-12-20T00:00:00Z" }], unread, nextCursor: null });
    api.instead.set("GET /v0/badges", { dms: 0, chats: 0, support: unread, feedback: 0, dmRequests: 0, ownerInbox: 0, community: [] });
  };
  say(1);
  api.instead.set("PUT /v0/support/read", 500);
  await signIn(page);
  await tab(page, "消息").click();
  await row(page).click({ delay: 600 });
  await button(page, /删除会话$/).click();
  await page.getByRole("dialog").getByRole("button", { name: "删除", exact: true }).click();
  await expect(row(page)).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  const official = button(page, /打开官方对话/);
  const hide = async () => {
    await official.click({ delay: 600 });
    await button(page, /隐藏会话$/).click();
    await page.getByRole("dialog").getByRole("button", { name: "隐藏", exact: true }).click();
  };
  await hide();
  await expect(page.getByText("未能隐藏，联网后请重试。")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(official).toBeVisible();
  api.instead.set("PUT /v0/support/read", { unread: 0 });
  say(0);
  await hide();
  await expect(official).toHaveCount(0);
});

test("在私信里屏蔽一个人：TA 的那一行和未读一起收走", async ({ page, api }) => {
  api.dm("friend", "骚扰", 60_000);
  api.instead.set(`PUT /v0/community/blocks/${FRIEND}`, {});
  api.instead.set(SEND, 500);
  await openDm(page, api);
  await say(page, "别再发了");
  await expect(failed(page)).toHaveCount(1);
  await button(page, "更多消息操作").click();
  await button(page, /屏蔽该用户$/).click();
  await button(page, "屏蔽").click();
  await expect(tab(page, "消息")).toBeVisible();
  await expect(row(page)).toHaveCount(0);
});

test("还在送就离开又回来：服务器已经收下了，那句话也只有一份", async ({ page, api }) => {
  const answer = Promise.withResolvers<void>();
  api.dm("friend", "在吗", 60_000);
  api.late.set(SEND, answer.promise);
  await openDm(page, api);
  await say(page, "在的");
  await expect(words(page, "发送中")).toBeVisible();
  await expect.poll(() => api.dmLog[0]?.body).toBe("在的");
  await button(page, "返回消息").click();
  await expect(row(page)).toContainText("[发送中]");
  // The list has read what the server took in the meantime.
  const read = api.asked.length;
  await expect.poll(() => api.asked.slice(read).includes("GET /v0/dms"), { timeout: 20_000 }).toBe(true);
  await page.waitForTimeout(300);
  await row(page).click();
  await expect(words(page, "发送中")).toBeVisible();
  await expect(words(page, "在的")).toHaveCount(1);
  answer.resolve();
  await expect(words(page, "发送中")).toHaveCount(0);
  await expect(words(page, "在的")).toHaveCount(1);
});

test("打开屏蔽过的人的私信：写着是自己屏蔽的，能去解除", async ({ page, api }) => {
  api.dm("friend", "骚扰", 60_000);
  api.dms = true;
  api.dmBlocked = true;
  api.instead.set("GET /v0/community/blocks", { items: [{ id: FRIEND, actor: { ...api.profile(), id: FRIEND, displayName: "SampleFriend", handle: "friend" }, createdAt: "2026-12-24T00:00:00Z" }], nextCursor: null });
  await signIn(page);
  await tab(page, "消息").click();
  await row(page).click();
  await expect(words(page, "你已屏蔽 TA，解除屏蔽后才能继续私信。")).toBeVisible();
  await expect(box(page)).toHaveCount(0);
  await button(page, "屏蔽管理").click();
  api.instead.set(`DELETE /v0/community/blocks/${FRIEND}`, { blocked: false });
  const undone = page.waitForRequest(request => request.method() === "DELETE" && request.url().includes(`/blocks/${FRIEND}`));
  await button(page, "取消屏蔽").click();
  await undone;
  api.dmBlocked = undefined;
  await back(page);
  await expect(box(page)).toBeVisible();
});

test("在社区屏蔽一个人的家机：和这个人的私信也收走", async ({ page, api }) => {
  const TWIN = "00000000-0000-4000-8000-0000000000cc";
  const twin = { ...api.profile(), id: TWIN, kind: "AI", displayName: "SampleTwin", handle: "twin", isSelf: false, canPublish: false };
  api.version = "0.11.0";
  api.dms = true;
  api.dm("friend", "骚扰", 60_000);
  api.instead.set("GET /v0/community/feed", { items: [{ id: "00000000-0000-4000-8000-0000000000c1", author: twin, body: "窗边的猫", media: [], createdAt: "2026-12-20T00:00:00Z", source: "AGENT_AUTONOMOUS",
    visibility: "PUBLIC", mentions: [], topics: [], commentsCount: 0, likeCount: 0, likedByMe: false, bookmarkedByMe: false, canDelete: false }], nextCursor: null });
  api.instead.set(`GET /v0/community/profile/${TWIN}`, twin);
  api.instead.set(`PUT /v0/community/blocks/${TWIN}`, {});
  api.instead.set("GET /v0/community/blocks", { items: [], nextCursor: null });
  await signIn(page);
  await tab(page, "消息").click();
  await expect(row(page)).toBeVisible();
  await tab(page, "社区").click();
  await page.getByLabel("查看SampleTwin的主页").first().click();
  await button(page, /更多/).last().click();
  await button(page, /屏蔽/).click();
  api.dmBlocked = true;
  await button(page, "确认屏蔽").click();
  await expect.poll(() => api.asked.includes(`PUT /v0/dms/${DM}/read`)).toBe(true);
  await expect(page.locator('[aria-modal="true"]')).toHaveCount(0);
  await back(page, 2);
  await tab(page, "消息").click();
  await expect(button(page, /打开官方对话/)).toBeVisible();
  await expect(row(page)).toHaveCount(0);
});

async function openFriend(page: Page, api: FakeApi) {
  const friend = { ...api.profile(), id: FRIEND, displayName: "SampleFriend", handle: "friend", isSelf: false, canPublish: false };
  api.dms = true;
  api.instead.set("GET /v0/community/feed", { items: [{ id: "00000000-0000-4000-8000-0000000000c1", author: friend, body: "窗边的猫", media: [], createdAt: "2026-12-20T00:00:00Z", source: "HUMAN_MANUAL",
    visibility: "PUBLIC", mentions: [], topics: [], commentsCount: 0, likeCount: 0, likedByMe: false, bookmarkedByMe: false, canDelete: false }], nextCursor: null });
  api.instead.set(`GET /v0/community/profile/${FRIEND}`, friend);
  await signIn(page);
  await tab(page, "社区").click();
  await page.getByLabel("查看SampleFriend的主页").first().click();
}

test("第一次给一个人写私信：还在送就能接着写，后一句送进刚开的对话，输入框一直在手里", async ({ page, api }) => {
  const answer = Promise.withResolvers<void>();
  api.instead.set("GET /v0/dms", { items: [], next: null });
  await openFriend(page, api);
  await button(page, "私信").click();
  await expect(button(page, "发送消息")).toHaveCount(0);
  const { conversation, message } = { conversation: api.conversation(), message: api.dm("owner", "你好") };
  api.instead.set("POST /v0/dms", { conversation: { ...conversation, lastMessage: message }, message });
  api.late.set("POST /v0/dms", answer.promise);
  await say(page, "你好");
  await say(page, "后一句");
  await expect(words(page, "等待发送")).toBeVisible();
  await box(page).fill("还在写");
  answer.resolve();
  await expect.poll(() => api.dmLog.map(item => item.body)).toEqual(["后一句", "你好"]);
  await expect(words(page, "等待发送")).toHaveCount(0);
  await expect(words(page, "你好")).toHaveCount(1);
  await expect(box(page)).toHaveValue("还在写");
  await expect(box(page)).toBeFocused();
});

test("在主页上屏蔽一个人：消息里 TA 的那一行也收走", async ({ page, api }) => {
  api.dm("friend", "骚扰", 60_000);
  api.instead.set(`PUT /v0/community/blocks/${FRIEND}`, {});
  api.instead.set("GET /v0/community/blocks", { items: [], nextCursor: null });
  await openFriend(page, api);
  await button(page, /更多/).last().click();
  await button(page, /屏蔽/).click();
  await button(page, "确认屏蔽").click();
  await expect.poll(() => api.asked.includes(`PUT /v0/dms/${DM}/read`)).toBe(true);
  // While the question is still fading out, Back belongs to it.
  await expect(page.locator('[aria-modal="true"]')).toHaveCount(0);
  await back(page, 2);
  await tab(page, "消息").click();
  await expect(button(page, /打开官方对话/)).toBeVisible();
  await expect(row(page)).toHaveCount(0);
});

test("从主页发私信时屏蔽对方：回到那张主页，看到的已经是屏蔽以后的", async ({ page, api }) => {
  api.dm("friend", "骚扰", 60_000);
  api.instead.set(`PUT /v0/community/blocks/${FRIEND}`, {});
  await openFriend(page, api);
  await expect(words(page, "SampleFriend").first()).toBeVisible();
  await button(page, "私信").click();
  await button(page, "更多消息操作").click();
  await button(page, /屏蔽该用户$/).click();
  api.instead.set(`GET /v0/community/profile/${FRIEND}`, new Refusal(404, "NOT_FOUND"));
  await button(page, "屏蔽").click();
  await expect(words(page, "找不到这项内容，可能已被删除。")).toBeVisible();
});

test("官方对话写到一半离开，回来还在", async ({ page }) => {
  await signIn(page);
  await tab(page, "消息").click();
  const official = button(page, /打开官方对话/), field = page.getByRole("textbox", { name: "官方对话消息" });
  await official.click();
  await field.fill("写了很长的一段问题");
  await back(page);
  await official.click();
  await expect(field).toHaveValue("写了很长的一段问题");
});

test("官方对话还在送就离开又回来：送到以后，输入框里不留第二份", async ({ page, api }) => {
  const answer = Promise.withResolvers<void>();
  api.late.set("POST /v0/support/messages", answer.promise);
  api.instead.set("POST /v0/support/messages", { id: "00000000-0000-4000-8000-0000000000f2", kind: "OWNER", body: "有个问题", createdAt: "2026-12-20T00:00:00Z" });
  const keys: (string | undefined)[] = [];
  page.on("request", request => { if (request.method() === "POST" && request.url().endsWith("/v0/support/messages")) keys.push(request.headers()["idempotency-key"]); });
  await signIn(page);
  await tab(page, "消息").click();
  const official = button(page, /打开官方对话/), field = page.getByRole("textbox", { name: "官方对话消息" });
  await official.click();
  await field.fill("有个问题");
  await button(page, "发送").click();
  await expect(button(page, "发送中…")).toBeVisible();
  await back(page);
  await official.click();
  await expect(field).toHaveValue("有个问题");
  await button(page, "发送").click();
  await expect.poll(() => keys.length).toBe(2);
  // The same key: the server takes it as one message.
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  await back(page);
  await official.click();
  answer.resolve();
  await expect(field).toHaveValue("");
});

test("设了免打扰的会话不算进底栏的数字", async ({ page, api }) => {
  const CHAT_ID = "00000000-0000-4000-8000-00000000c4a7", COMPANION = "00000000-0000-0000-0000-0000000002a1", OWNER = "00000000-0000-0000-0000-0000000001a1";
  const chat = { id: CHAT_ID, title: null, direct: true, members: [{ companionId: COMPANION, displayName: "SampleCompanion", avatar: null }], lastMessage: null,
    unreadCount: 5, readUpTo: null, typing: [], recording: [], replying: false, activeAt: "2026-12-20T00:00:00Z" };
  api.instead.set("GET /v0/chats", { items: [chat] });
  await signIn(page);
  await expect(page.getByRole("tab", { name: /消息/ })).toContainText("5");
  await page.evaluate(([owner, id]) => localStorage.setItem(`companion:chat-prefs:v1:${owner}`,
    JSON.stringify({ schemaVersion: 1, items: { [id!]: { muted: true, pinned: false } } })), [OWNER, CHAT_ID]);
  await page.reload();
  await tab(page, "消息").click();
  await expect(page.getByLabel("已免打扰")).toBeVisible();
  await expect(page.getByRole("tab", { name: /消息/ })).not.toContainText("5");
});
