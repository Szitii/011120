import { button, expect, live, signIn, test, words } from "./app.ts";

test.skip(live, "和服务器无关，对着假接口跑一遍就够");

test("连续用满两小时的提醒不打断打字，也不叠在别的弹层上，停下来才出现", async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => localStorage.setItem("companion:usage-stretch:v1",
    JSON.stringify({ usedMs: 2 * 60 * 60_000, answered: 0, seenAt: Date.now() })));
  await signIn(page);
  const reminder = page.getByRole("dialog").filter({ hasText: "你已经连续用了" });
  await button(page, "聊天").click();
  const composer = page.getByTestId("chat-composer");
  /** What came due is drawn in the browser's own time, not in the clock's. */
  const pass = async (ms: number) => { await page.clock.runFor(ms); await page.waitForTimeout(300); };
  for (const text of ["写", "写着", "写着写着"]) {
    await composer.fill(text);
    await pass(20_000);
    await expect(reminder).toHaveCount(0);
  }
  await button(page, "发送消息").click();
  await pass(2_000);
  await words(page, "写着写着").hover();
  await page.mouse.down();
  await pass(1_000);
  await page.mouse.up();
  await expect(button(page, /复制文字/)).toBeVisible();
  await pass(60_000);
  await expect(reminder).toHaveCount(0);
  await page.keyboard.press("Escape");
  await pass(40_000);
  await expect(reminder).toBeVisible();
  await button(page, "继续").click();
  await pass(60_000);
  await expect(reminder).toHaveCount(0);
});
