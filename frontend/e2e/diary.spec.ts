import type { DiaryEntry, DiaryPage } from "../../contracts/chat.ts";
import { API } from "./addresses.ts";
import { button, expect, live, signIn, tab, test, words } from "./app.ts";
import type { FakeApi } from "./fake-api.ts";
import type { Page } from "@playwright/test";

// The diary as a book: the shelf, turning its pages, and what can be done with an entry.
test.skip(live, "要让服务器给出这些回答，只能对着假接口跑");

const COMPANION = "00000000-0000-0000-0000-0000000002a1", DIARY = `/v0/companions/${COMPANION}/diary`;
const entry = (n: number): DiaryEntry => ({ id: `00000000-0000-4000-9000-0000000000d${n}`, companionId: COMPANION, body: `第 ${n} 天的事。`, writtenAt: `2026-12-0${n}T01:00:00Z` });

/** Two pages of entries, newest first; what is deleted is gone from both. */
async function shelf(page: Page, api: FakeApi, count = 3) {
  const kept = Array.from({ length: count }, (_, n) => entry(count - n));
  api.instead.set(`POST ${DIARY}`, { status: "NOT_DUE", entry: null, nextAt: null, failure: null });
  await page.route(`${API}${DIARY}*`, route => {
    if (route.request().method() !== "GET") return route.fallback();
    const older = new URL(route.request().url()).searchParams.has("cursor");
    const json: DiaryPage = { items: older ? kept.slice(2) : kept.slice(0, 2), nextCursor: older || kept.length <= 2 ? null : "older", writing: false };
    return route.fulfill({ json, headers: { "access-control-allow-origin": "*" } });
  });
  await page.route(`${API}${DIARY}/*`, route => {
    const at = kept.findIndex(item => route.request().url().endsWith(item.id));
    if (route.request().method() === "DELETE" && at >= 0) kept.splice(at, 1);
    return route.fulfill({ json: { deleted: true }, headers: { "access-control-allow-origin": "*", "access-control-allow-methods": "*", "access-control-allow-headers": "*" } });
  });
  await signIn(page);
  await tab(page, "小家").click();
  await button(page, /^日记/).click();
  await expect(page.getByText(/^共 \d\+? 篇/)).toBeVisible();
}

/** The foot of the page on top: the one behind it and the back of the turning one are drawn as well, and cannot be touched. */
const shows = (page: Page, number: string) => expect.poll(() => page.evaluate(() => [...document.querySelectorAll("div")].filter(part => {
  if (part.childElementCount || !/^\d+ \/ \d+ · AI 生成/.test(part.textContent)) return false;
  const { x, y, width, height } = part.getBoundingClientRect();
  return document.elementFromPoint(x + width / 2, y + height / 2) === part;
}).map(part => part.textContent))).toEqual([`${number} · AI 生成`]);
/** Drawn on one of them. */
const written = (page: Page, text: string) => expect(words(page, text).first()).toBeVisible();

async function drag(page: Page, from: number, to: number) {
  const y = 420;
  // As a person would: while a page is still settling, a drag from the edge does not count as the way out.
  await page.waitForTimeout(300);
  await page.mouse.move(from, y);
  await page.mouse.down();
  for (let step = 1; step <= 12; step++) await page.mouse.move(from + (to - from) * step / 12, y);
  await page.mouse.up();
}

for (const reducedMotion of ["reduce", "no-preference"] as const) test.describe(`动效 ${reducedMotion}`, () => {
  test.use({ contextOptions: { reducedMotion } });

  test("翻日记：点角、往左拖、往右拖，翻到读过的最后一篇就接着读更早的；合上再打开还在那一页", async ({ page, api }) => {
    await shelf(page, api);
    await expect(page.getByText(/^共 2\+ 篇/)).toBeVisible();
    await button(page, "打开 SampleCompanion 的日记").click();
    await shows(page, "1 / 2");
    await written(page, "第 3 天的事。");
    await button(page, "翻到下一页").click();
    await shows(page, "2 / 2");
    await written(page, "第 2 天的事。");
    await drag(page, 330, 90);
    await shows(page, "3 / 3");
    await written(page, "第 1 天的事。");
    await expect(button(page, "翻到下一页")).toHaveCount(0);
    // Too short a pull: the page falls back.
    await drag(page, 200, 215);
    await shows(page, "3 / 3");
    await drag(page, 190, 370);
    await shows(page, "2 / 3");

    // From the left edge it is the way back to the shelf.
    await drag(page, 40, 200);
    await expect(button(page, "打开 SampleCompanion 的日记")).toBeVisible();
    await button(page, "打开 SampleCompanion 的日记").click();
    await shows(page, "2 / 3");
  });
});

test.describe("电脑上", () => {
  test.use({ viewport: { width: 1280, height: 844 } });

  test("在中间那一列里拖，一样翻页", async ({ page, api }) => {
    await shelf(page, api);
    await button(page, "打开 SampleCompanion 的日记").click();
    await shows(page, "1 / 2");
    await drag(page, 780, 540);
    await shows(page, "2 / 2");
    await drag(page, 640, 820);
    await shows(page, "1 / 2");
  });
});

test("日记的菜单：复制、检查能不能写、刷新、删除", async ({ page, api }) => {
  const copied: string[] = [];
  await page.exposeFunction("copied", (text: string) => { copied.push(text); });
  await page.addInitScript(() => { navigator.clipboard.writeText = async text => { (window as unknown as { copied(text: string): void }).copied(text); }; });
  await shelf(page, api);
  await button(page, "打开 SampleCompanion 的日记").click();
  const menu = (name: string | RegExp) => page.getByRole("dialog").getByRole("button", { name });
  const open = () => button(page, "更多日记操作").click();
  await shows(page, "1 / 2");
  // Opening the book asks as well, and says nothing about it.
  await expect(page.getByText(/还没到写下一篇/)).toHaveCount(0);
  await open();
  await menu(/复制日记/).click();
  await expect(words(page, "日记已复制。")).toBeVisible();
  expect(copied).toEqual(["SampleCompanion的日记 · 2026年12月3日\n\n第 3 天的事。\n\n（由 AI 家机生成）"]);

  await open();
  await menu(/检查能否写日记/).click();
  await expect(words(page, "还没到写下一篇日记的时间。")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await open();
  await menu(/删除这篇日记/).click();
  await expect(page.getByText("删除后无法恢复。")).toBeVisible();
  await menu("取消").click();
  await expect(page.getByText("删除后无法恢复。")).toHaveCount(0);
  await menu(/删除这篇日记/).click();
  await menu("确认删除").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await shows(page, "1 / 1");
  await written(page, "第 2 天的事。");
  await expect(words(page, "还没到写下一篇日记的时间。")).toHaveCount(0);

  await open();
  await menu(/刷新日记/).click();
  await shows(page, "1 / 2");
});

test("别处正在写的日记：写着正在写，写好了自己出现；读不出来时书架上能重读", async ({ page, api }) => {
  let state: "failing" | "writing" | "written" = "failing";
  api.instead.set(`POST ${DIARY}`, { status: "WRITING", entry: null, nextAt: null, failure: null });
  await page.route(`${API}${DIARY}*`, route => {
    if (route.request().method() !== "GET") return route.fallback();
    if (state === "failing") return route.fulfill({ status: 500, json: {}, headers: { "access-control-allow-origin": "*" } });
    return route.fulfill({ json: { items: state === "written" ? [entry(1)] : [], nextCursor: null, writing: state === "writing" } satisfies DiaryPage, headers: { "access-control-allow-origin": "*" } });
  });
  await signIn(page);
  await tab(page, "小家").click();
  await button(page, /^日记/).click();
  await expect(button(page, "重新读取书架")).toBeVisible();
  state = "writing";
  await button(page, "重新读取书架").click();
  await expect(page.getByText(/共 0 篇/)).toBeVisible();
  await button(page, "打开 SampleCompanion 的日记").click();
  await expect(words(page, "TA 正在写日记…")).toBeVisible();
  state = "written";
  await shows(page, "1 / 1");
  await expect(words(page, "TA 正在写日记…")).toHaveCount(0);
});
