import type { Locator, Page } from "@playwright/test";
import { button, expect, signIn, tab, test } from "./app.ts";

// An iPhone's keyboard lies over the page (src/state/web-keyboard.ts). Chrome has none: it is told that less can be seen.
test.use({ viewport: { width: 402, height: 714 } });

const SEEN = 285;
const keyboard = (page: Page, open: boolean) => page.evaluate(seen => {
  const view = window.visualViewport!;
  if (seen) Object.defineProperty(view, "height", { configurable: true, get: () => seen });
  else Reflect.deleteProperty(view, "height");
  view.dispatchEvent(new Event("resize"));
}, open ? SEEN : 0);
/** Between the top of the page and the keyboard, and nothing drawn over it. */
const inSight = (what: Locator) => expect(async () => {
  const box = (await what.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(SEEN + 1);
  expect(await what.evaluate(element => {
    const { x, y, width, height } = element.getBoundingClientRect(), top = document.elementFromPoint(x + width / 2, y + height / 2);
    return element.contains(top) || !!top?.contains(element);
  })).toBe(true);
}).toPass({ timeout: 5_000 });

test("iPhone 上聊天打字：名字和返回键还在，输入框紧贴键盘；收起键盘又铺满", async ({ page }) => {
  await signIn(page);
  await button(page, "聊天").click();
  const composer = page.getByTestId("chat-composer");
  await composer.click();
  await keyboard(page, true);
  await inSight(composer);
  await inSight(button(page, "返回小家"));
  expect(SEEN - (await composer.boundingBox())!.y).toBeLessThan(80);
  await composer.blur();
  await keyboard(page, false);
  await expect.poll(async () => (await composer.boundingBox())!.y).toBeGreaterThan(600);
});

test("iPhone 上在弹层里打字：正在填的那一格和按钮都在键盘上面", async ({ page }) => {
  await signIn(page);
  await tab(page, "我的").click();
  await button(page, "打开设置").click();
  await button(page, /修改密码/).click();
  const last = page.getByRole("textbox", { name: "确认新密码" });
  await last.click();
  await keyboard(page, true);
  await inSight(last);
  await inSight(button(page, "确认修改"));
});
