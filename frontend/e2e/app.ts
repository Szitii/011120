import { expect, test as base, type Page, type Route } from "@playwright/test";
import { LEGAL_DOCUMENTS } from "../../contracts/legal.ts";
import { API, SUPABASE } from "./addresses.ts";
import { FakeApi } from "./fake-api.ts";
import { ACCESS_TOKEN, ACCOUNT, fakeSupabase } from "./fake-supabase.ts";

export const live = process.env.E2E_LIVE === "1";
export { expect };

/** The browser reports every answer of 400 and up by itself; what the app makes of them is the app's own business. */
const HTTP_STATUS = /^Failed to load resource: the server responded/;

/**
 * `api` is the played API (undefined in a live run). Whatever a journey does, an uncaught error or anything
 * written to the console as an error fails it, a refusal of the content policy included; a journey that
 * breaks something on purpose says so with `expected`.
 */
export const test = base.extend<{ api: FakeApi; problems: string[] }>({
  problems: [async ({ page }, use) => {
    const problems: string[] = [];
    page.on("pageerror", error => problems.push(`uncaught: ${error.stack ?? error.message}`));
    page.on("console", message => { if (message.type() === "error" && !HTTP_STATUS.test(message.text())) problems.push(`console: ${message.text()}`); });
    await use(problems);
    expect(problems).toEqual([]);
  }, { auto: true }],
  api: [async ({ page }, use) => {
    const api = new FakeApi();
    await fakeSupabase(page);
    if (live) await agreeToPapers();
    else await api.install(page);
    await use(api);
  }, { auto: true }],
});

/** The Owner in the dev database has agreed to nothing yet, and the page that asks stands in front of everything else. */
async function agreeToPapers() {
  const answer = await fetch(`${API}/v0/legal/accept`, { method: "PUT",
    headers: { authorization: `Bearer ${ACCESS_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({ documents: LEGAL_DOCUMENTS.map(({ key, version }) => ({ key, version })) }) });
  expect(answer.status, await answer.text()).toBe(200);
}

/** The errors this journey caused, and no others. */
export function expected(problems: string[], what: RegExp) {
  expect(problems.filter(problem => !what.test(problem))).toEqual([]);
  expect(problems).not.toEqual([]);
  problems.length = 0;
}

/** Nothing answers any more, neither the API nor Supabase. The returned function brings the network back. */
export async function goOffline(page: Page) {
  const hosts = [`${API}/**`, `${SUPABASE}/**`], refuse = (route: Route) => route.abort("internetdisconnected");
  for (const host of hosts) await page.route(host, refuse);
  return async () => { for (const host of hosts) await page.unroute(host, refuse); };
}

export const tab = (page: Page, name: "社区" | "小家" | "消息" | "我的") => page.getByRole("tab", { name, exact: true });
export const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });

/** The browser's Back. The app puts its entry in the history again after each one: pressed faster than any person can, the next would find none and leave. */
export async function back(page: Page, times = 1) {
  for (let step = 0; step < times; step++) {
    await page.goBack();
    await page.waitForTimeout(100);
  }
}

/** The page that asks somebody to agree to the papers, in place of the app. */
export const askPage = (page: Page) => page.getByRole("heading", { name: "请先阅读并同意" });

/** On the page in front: the main pages stay drawn behind it, and show parts of the same words. */
export const words = (page: Page, text: string) => page.getByText(text, { exact: true }).and(page.locator(':not([aria-hidden="true"] *)'));

/** `arrived`: what is there afterwards, when it is not the app itself. A second time in one journey, it is the same running app. */
export async function signIn(page: Page, arrived = tab(page, "小家")) {
  if (page.url() === "about:blank") await page.goto("/");
  await page.getByRole("textbox", { name: "邮箱" }).fill(ACCOUNT.email);
  await page.getByRole("textbox", { name: "密码" }).fill(ACCOUNT.password);
  await button(page, "登录").click();
  await expect(arrived).toBeVisible();
}

/** What tapping a notification on a phone does: a chat opens, whatever is open in the app. */
export const openChatFromOutside = (page: Page) => page.evaluate(companionId => {
  type Fiber = { return: Fiber | null; memoizedProps?: { onOpenCompanionChat?: (item: { companionId: string; displayName: string }) => void } };
  for (const element of document.querySelectorAll("*")) {
    const key = Object.keys(element).find(name => name.startsWith("__reactFiber$"));
    for (let fiber = key ? (element as unknown as Record<string, Fiber | null>)[key] : null; fiber; fiber = fiber.return) {
      const open = fiber.memoizedProps?.onOpenCompanionChat;
      if (open) return open({ companionId, displayName: "SampleCompanion" });
    }
  }
}, "00000000-0000-0000-0000-0000000002a1");
