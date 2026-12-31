import type { Locator, Page } from "@playwright/test";
import { WEB_FRAME } from "../src/theme/layoutTokens.ts";
import { button, expect, live, signIn, tab, test, words } from "./app.ts";

// The web version on a computer: one column in the middle, as public/index.html and WEB_FRAME both say.
test.use({ viewport: { width: 1280, height: 800 } });

const LEFT = (1280 - WEB_FRAME.width) / 2, RIGHT = LEFT + WEB_FRAME.width;

async function edges(what: Locator) {
  const box = await what.boundingBox();
  if (box === null) throw new Error("Not on the screen");
  return { left: box.x, right: box.x + box.width, width: box.width, middle: box.x + box.width / 2 };
}
/** Everything drawn, the sheets too, that sticks out of the column. */
const outside = (page: Page) => page.evaluate(([left, right]) => [...document.querySelectorAll("body *")].filter(element => {
  const { x, width, height } = element.getBoundingClientRect();
  return width > 0 && height > 0 && element.checkVisibility({ opacityProperty: true }) && width > right! - left! + 1;
}).map(element => element.outerHTML.slice(0, 160)), [LEFT, RIGHT]);

test("电脑上：四个主页面都在中间一列，不拉满整屏", async ({ page }) => {
  await page.goto("/");
  expect(await edges(page.locator("body"))).toMatchObject({ left: LEFT, right: RIGHT });
  await signIn(page);
  for (const name of ["社区", "消息", "我的", "小家"] as const) {
    await tab(page, name).click();
    await expect(tab(page, name)).toHaveAttribute("aria-selected", "true");
    const dock = await edges(page.getByRole("tablist").last());
    expect(dock.left, name).toBeGreaterThanOrEqual(LEFT);
    expect(dock.right, name).toBeLessThanOrEqual(RIGHT);
    expect(await outside(page), name).toEqual([]);
  }
  // The room grows with the column: any wider, and the dock of a small laptop lies over what is under the room.
  const row = await button(page, "日记").boundingBox(), dock = await page.getByRole("tablist").last().boundingBox();
  expect(row!.y + row!.height).toBeLessThanOrEqual(dock!.y);
});

test("矮的窗口（笔记本、带工具栏的手机浏览器）：不用滚动，小家的按钮就在底栏上面", async ({ page }) => {
  await signIn(page);
  for (const [width, height, names] of [[1366, 760, ["聊天", "日记"]], [1366, 625, ["聊天", "日记"]], [1366, 600, ["聊天"]], [390, 664, ["聊天", "日记"]], [375, 549, ["聊天"]]] as const) {
    await page.setViewportSize({ width, height });
    await expect(async () => {
      const dock = (await page.getByRole("tablist").last().boundingBox())!.y;
      for (const name of names) {
        const box = (await button(page, name).boundingBox())!;
        expect(box.y + box.height, `${name}，窗口 ${width}x${height}`).toBeLessThanOrEqual(dock + 8);
      }
    }).toPass({ timeout: 5_000 });
  }
  await button(page, "聊天").click();
  await expect(page.getByTestId("chat-composer")).toBeVisible();
});

test("电脑上：弹层也在这一列里；长按家机，菜单出现在按下的地方", async ({ page }) => {
  await signIn(page);
  await tab(page, "我的").click();
  const companion = button(page, "打开 SampleCompanion 的主页"), { middle } = await edges(companion);
  await companion.click({ delay: 900 });
  const menu = await edges(page.getByRole("menuitem", { name: "看主页" }));
  expect(menu.left).toBeGreaterThanOrEqual(LEFT);
  expect(menu.left).toBeLessThanOrEqual(middle);
  expect(menu.right).toBeGreaterThanOrEqual(middle);
  const sheet = await edges(page.locator('body > :not(#root) [aria-modal="true"]'));
  expect(sheet).toMatchObject({ left: LEFT, right: RIGHT });
});

test("电脑上：聊天气泡按这一列算宽度；窗口拉窄以后铺满，再拉宽又回到中间", async ({ page, api }) => {
  test.skip(live, "要一句很长的话，只能对着假接口跑");
  const long = "今天路过那家花店，门口摆了一排向日葵，我想起你说过喜欢亮一点的颜色，就多看了一会儿。".repeat(3);
  api.say("companion", long);
  await signIn(page);
  await button(page, "聊天").click();
  const text = words(page, long);
  await expect(text).toBeVisible();
  const width = async () => (await edges(text)).width, wide = await width();
  expect(wide).toBeLessThanOrEqual(WEB_FRAME.width * 0.72);
  expect(wide).toBeGreaterThan(WEB_FRAME.width * 0.5);
  await page.setViewportSize({ width: 390, height: 800 });
  await expect.poll(width).toBeLessThan(wide - 10);
  expect(await edges(page.locator("body"))).toMatchObject({ left: 0, right: 390 });
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect.poll(width).toBe(wide);
  expect(await outside(page)).toEqual([]);
});
