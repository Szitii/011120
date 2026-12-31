import type { Page } from "@playwright/test";
import type { ActiveIdentityContext } from "../src/contracts.ts";
import { API } from "./addresses.ts";
import { button, expect, live, signIn, tab, test } from "./app.ts";

// Between the user and a companion: who the community sees, and what of the user's own stays away meanwhile.
test.skip(live, "要服务器给出特定的回答，只能对着假接口跑");

const OWNER = "00000000-0000-0000-0000-0000000001a1", COMPANION = "00000000-0000-0000-0000-0000000002a1";
const headers = { "access-control-allow-origin": "*" };

/** The server's answer for the companion's view: `refused` says no until it is turned off. */
async function companionView(page: Page) {
  const server = { refused: false };
  await page.route(url => url.href.startsWith(API) && url.pathname === "/v0/identity-context" && url.searchParams.has("activeSubjectId"), route => {
    if (route.request().method() !== "GET") return route.fallback();
    if (server.refused) return route.fulfill({ status: 503, headers, json: { status: 503, code: "UNAVAILABLE", messageClass: "SERVER", retryHint: "RETRY", traceId: "e2e" } });
    return route.fulfill({ headers, json: { viewer: { ownerId: OWNER }, viewMode: "COMPANION", relationship: "OWNER_OF", capabilities: {},
      activeSubject: { id: COMPANION, kind: "COMPANION", presentation: { displayName: "SampleCompanion" } } } satisfies ActiveIdentityContext });
  });
  return server;
}

const companion = (page: Page) => page.getByRole("radio", { name: /SampleCompanion/ });
const choose = async (page: Page) => {
  await tab(page, "我的").click();
  await button(page, "切换社区身份").click();
  await companion(page).click();
};

test("切换到家机视角：小家和聊天收起来，切回用户后还是原来的小家", async ({ page }) => {
  await companionView(page);
  await signIn(page);
  await expect(button(page, "布置小家")).toBeVisible();
  await choose(page);
  await expect(page.getByText("已切换至家机视角")).toBeVisible();
  await tab(page, "小家").click();
  await expect(page.getByText("切回用户身份可查看房间和共同生活记录。")).toBeVisible();
  await expect(button(page, "布置小家")).toHaveCount(0);
  await button(page, "切回用户身份").click();
  await expect(page.getByText("已切换至用户视角")).toBeVisible();
  await tab(page, "小家").click();
  await expect(button(page, "布置小家")).toBeVisible();
});

test("切换没成：身份没有变，抽屉再打开并说明原因，再点一次就成", async ({ page }) => {
  const server = await companionView(page);
  server.refused = true;
  await signIn(page);
  await choose(page);
  await expect(page.getByText(/切换身份失败。/)).toBeVisible();
  server.refused = false;
  await companion(page).click();
  await expect(page.getByText("已切换至家机视角")).toBeVisible();
});
