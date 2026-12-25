import { type Page } from "@playwright/test";
import { button, expect, live, signIn, tab, test } from "./app.ts";
import { Refusal, type FakeApi } from "./fake-api.ts";

// A post with a picture that does not go out the first time, and the skills in the plaza.
test.skip(live, "本地开发环境没有 Supabase 的文件存储");

const POST = "POST /v0/community/posts";
const body = (page: Page) => page.getByRole("textbox", { name: "动态正文" });
const publish = (page: Page) => button(page, /，发布$/);
const card = (page: Page, text: string) => button(page, new RegExp(`${text}.*查看动态详情`));

/** Sends a post with one picture; `uploads` are the names the pictures were stored under. */
async function writeWithPicture(page: Page, text: string) {
  const uploads: string[] = [];
  page.on("request", request => { if (request.method() === "POST" && request.url().includes("/storage/v1/object/media/")) uploads.push(request.url()); });
  await signIn(page);
  await tab(page, "社区").click();
  await button(page, "发动态").click();
  await body(page).fill(text);
  const picker = page.waitForEvent("filechooser");
  await button(page, "添加照片").click();
  await (await picker).setFiles("assets/brand/icon.png");
  await expect(button(page, "预览第 1 张照片")).toBeVisible();
  await expect(body(page)).toBeEditable();
  await publish(page).click();
  return uploads;
}

/** The names under which the app deleted uploaded pictures. */
function removals(page: Page) {
  const names: string[] = [];
  page.on("request", request => { if (request.method() === "DELETE" && request.url().includes("/storage/v1/object/media/")) names.push(request.url()); });
  return names;
}

async function reopen(page: Page, text: string) {
  await button(page, "发动态").click();
  await button(page, "草稿箱，共 1 条").click();
  await page.getByRole("dialog").getByText(text).click();
  await expect(button(page, "预览第 1 张照片")).toBeVisible();
}

const sent = (api: FakeApi) => api.asked.filter(asked => asked === POST).length;

test("带图动态没发出去：从草稿箱重发只有一条，图不用再传一遍", async ({ page, api }) => {
  api.instead.set(POST, 500);
  const uploads = await writeWithPicture(page, "窗外的云");
  await expect(page.getByText(/草稿已保留/)).toBeVisible();
  await expect(card(page, "窗外的云")).toHaveCount(0);
  api.instead.delete(POST);
  await reopen(page, "窗外的云");
  await publish(page).click();
  await expect(card(page, "窗外的云")).toHaveCount(1);
  expect([sent(api), uploads.length]).toEqual([2, 1]);
  await button(page, "发动态").click();
  await expect(body(page)).toBeVisible();
  await expect(button(page, /草稿箱/)).toHaveCount(0);
});

test("上次其实发出去了、改了字再发被拒：说清楚，再点一次能发成新的一篇", async ({ page, api }) => {
  api.instead.set(POST, 500);
  const removed = removals(page);
  const uploads = await writeWithPicture(page, "散步");
  await expect(page.getByText(/草稿已保留/)).toBeVisible();
  api.instead.set(POST, new Refusal(400, "INVALID_REQUEST"));
  await reopen(page, "散步");
  await body(page).fill("散步回来");
  await publish(page).click();
  await expect(page.getByText(/上次可能已经发出去了，请先看看主页/)).toBeVisible();
  // It may belong to no post after all; the server keeps it if it does.
  await expect.poll(() => removed).toEqual(uploads);
  api.instead.delete(POST);
  await reopen(page, "散步回来");
  await publish(page).click();
  await expect(card(page, "散步回来")).toHaveCount(1);
  expect(uploads.length).toBe(2);
  expect(uploads[0]).not.toBe(uploads[1]);
});

test("打开着的草稿从草稿箱里删掉：离开时还会问要不要留，不留就把传上去的图一起删", async ({ page, api }) => {
  api.instead.set(POST, 500);
  const removed = removals(page);
  const uploads = await writeWithPicture(page, "下雨了");
  await expect(page.getByText(/草稿已保留/)).toBeVisible();
  await reopen(page, "下雨了");
  await button(page, "草稿箱，共 1 条").click();
  await button(page, "删除草稿").first().click();
  await page.getByRole("dialog").getByRole("button", { name: "删除草稿", exact: true }).click();
  await expect(button(page, /草稿箱/)).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(removed).toEqual([]);
  await button(page, "取消").click();
  await button(page, "不保存").click();
  await expect.poll(() => removed).toEqual(uploads);
});

test("草稿里的图在手机上找不到了：从草稿里拿掉，传上去的那份也不留", async ({ page, api }) => {
  api.instead.set(POST, 500);
  const removed = removals(page);
  const uploads = await writeWithPicture(page, "旧照片");
  await expect(page.getByText(/草稿已保留/)).toBeVisible();
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open("cw-album-v1", 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const work = open.result.transaction("media", "readwrite");
      work.objectStore("media").clear();
      work.oncomplete = () => { open.result.close(); resolve(); };
    };
  }));
  await button(page, "发动态").click();
  await button(page, "草稿箱，共 1 条").click();
  await page.getByRole("dialog").getByText("旧照片").click();
  await expect(page.getByText("已自动清理失效的草稿图片")).toBeVisible();
  await expect.poll(() => removed).toEqual(uploads);
});

test("技能广场是空的，也看得到官方技能：能直接开关，满了说清楚，开了几个算得对", async ({ page, api }) => {
  const COMPANION = "00000000-0000-0000-0000-0000000002a1", SKILL = "00000000-0000-4000-8000-0000000000e1";
  const skills = (enabled: boolean) => ({ maxEnabled: 5, official: [{ id: SKILL, title: "睡前故事", summary: "讲一个短故事", enabled }], shared: [], own: [] });
  api.instead.set("GET /v0/shared-skills", { items: [], nextCursor: null });
  api.instead.set(`GET /v0/companions/${COMPANION}/skills`, skills(false));
  api.instead.set(`PUT /v0/companions/${COMPANION}/skills/${SKILL}`, new Refusal(409, "INVALID_STATE"));
  await signIn(page);
  await tab(page, "社区").click();
  await button(page, "创作广场").click();
  await page.getByRole("tab", { name: "技能", exact: true }).click();
  await expect(page.getByText("广场还没有上架技能")).toBeVisible();
  const official = page.getByRole("switch", { name: "为 SampleCompanion 启用 睡前故事" });
  await expect(official).not.toBeChecked();
  await expect(page.getByText("已启用 0/5")).toBeVisible();
  await official.click();
  await expect(page.getByRole("alert").filter({ hasText: "开启技能数已达上限" })).toBeVisible();
  api.instead.set(`PUT /v0/companions/${COMPANION}/skills/${SKILL}`, skills(true));
  await official.click();
  await expect(official).toBeChecked();
  await expect(page.getByText("已启用 1/5")).toBeVisible();
});
