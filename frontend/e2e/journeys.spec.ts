import type { BrowserContext, Page } from "@playwright/test";
import type { LegalStatus } from "../../contracts/legal.ts";
import { API } from "./addresses.ts";
import { askPage, back, button, expect, live, signIn, tab, test, words } from "./app.ts";
import { ACCOUNT } from "./fake-supabase.ts";

// These run against the played API and, with E2E_LIVE=1, against the real one.

/** Words nobody said before, for a database that remembers. Letters: the server hides long numbers from the model. */
const once = (words: string) => `${words} ${[...String(Date.now())].map(digit => "abcdefghij"[Number(digit)]).join("")}`;

test("登录门：密码不对进不去，对了进到小家，刷新后还在，退出后回到登录页", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "欢迎回来" })).toBeVisible();
  await expect(tab(page, "社区")).toHaveCount(0);
  await page.getByRole("textbox", { name: "邮箱" }).fill(ACCOUNT.email);
  await page.getByRole("textbox", { name: "密码" }).fill("wrong password");
  await button(page, "登录").click();
  await expect(page.getByRole("alert").filter({ hasText: "请检查邮箱和密码" })).toBeVisible();
  await page.getByRole("textbox", { name: "密码" }).fill(ACCOUNT.password);
  await button(page, "登录").click();
  await expect(tab(page, "小家")).toHaveAttribute("aria-selected", "true");
  await page.reload();
  await expect(tab(page, "小家")).toBeVisible();
  await tab(page, "我的").click();
  await button(page, "打开设置").click();
  await button(page, /退出登录/).click();
  await button(page, "确认退出").click();
  await expect(page.getByRole("heading", { name: "欢迎回来" })).toBeVisible();
});

test("没同意过协议的人：两项都勾上才能继续，同意交给服务器，之后不再问", async ({ page, api }) => {
  if (!live) api.papers.agreed = false;
  // The Owner of the dev database agreed before the journey (app.ts): show the server's answer as it was before that.
  else await page.route(`${API}/v0/legal`, async route => {
    const answer = await route.fetch(), status = await answer.json() as LegalStatus;
    for (const paper of status.documents) paper.acceptedVersion = null;
    await route.fulfill({ response: answer, json: status });
  });
  await signIn(page, askPage(page));
  const [papers, sensitive] = await page.getByRole("checkbox").all();
  await expect(button(page, "同意并继续")).toBeDisabled();
  await papers!.click();
  await expect(button(page, "同意并继续")).toBeDisabled();
  await sensitive!.click();
  const accepted = page.waitForResponse(answer => answer.url().endsWith("/v0/legal/accept") && answer.request().method() === "PUT");
  await button(page, "同意并继续").click();
  expect((await accepted).status()).toBe(200);
  await expect(button(page, "聊天")).toBeVisible();
  await page.reload();
  await expect(button(page, "聊天")).toBeVisible();
  await expect(askPage(page)).toHaveCount(0);
});

test("四个主页面都打得开，来回切换不出错", async ({ page }) => {
  await signIn(page);
  await expect(button(page, "聊天")).toBeVisible();
  const top = async () => (await button(page, "沉浸模式").boundingBox())!.y;
  const first = await top();
  await tab(page, "社区").click();
  await expect(button(page, "发动态")).toBeVisible();
  await tab(page, "消息").click();
  await expect(page.getByRole("heading", { name: "消息" })).toBeVisible();
  await tab(page, "我的").click();
  await expect(button(page, "打开设置")).toBeVisible();
  for (const name of ["小家", "社区", "消息", "我的", "小家"] as const) {
    await tab(page, name).click();
    await expect(tab(page, name)).toHaveAttribute("aria-selected", "true");
  }
  // The page the app opens on stands where it stands later, also with 减弱动态效果 on.
  await expect.poll(top).toBe(first);
});

test("打开聊天发一句话，家机回复，重新打开还在", async ({ page }) => {
  const said = once("今天有点累");
  await signIn(page);
  await button(page, "聊天").click();
  await page.getByTestId("chat-composer").fill(said);
  await button(page, "发送消息").click();
  await expect(words(page, said)).toBeVisible();
  await expect(page.getByTestId("chat-composer")).toHaveValue("");
  await expect(words(page, `收到：「${said}」`)).toBeVisible({ timeout: 20_000 });
  await button(page, "返回小家").click();
  await button(page, "聊天").click();
  await expect(words(page, said)).toBeVisible();
});

test("浏览器的返回键一层一层退，不会把人带出 App", async ({ page }) => {
  await page.goto("about:blank");
  await signIn(page);
  await button(page, "聊天").click();
  await page.getByTestId("chat-composer").fill("还没写完");
  await back(page);
  await expect(page.getByTestId("chat-composer")).toHaveCount(0);
  await expect(tab(page, "小家")).toHaveAttribute("aria-selected", "true");

  await tab(page, "我的").click();
  await button(page, "打开设置").click();
  await button(page, /退出登录/).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await back(page);
  await expect(button(page, "确认退出")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "设置" })).toBeVisible();
  await back(page);
  await expect(tab(page, "我的")).toBeVisible();

  await tab(page, "小家").click();
  await button(page, "聊天").click();
  await expect(page.getByTestId("chat-composer")).toHaveValue("还没写完");
  await back(page);
  await expect(tab(page, "小家")).toBeVisible();
  await back(page);
  await expect(page).toHaveURL("about:blank");
});

test("布置小家、搜索消息、沉浸模式里按返回键：先退出这一步，不离开 App", async ({ page }) => {
  await page.goto("about:blank");
  await signIn(page);
  await button(page, "布置小家").click();
  await expect(words(page, "布置小家")).toBeVisible();
  await expect(tab(page, "小家")).toHaveCount(0);
  await back(page);
  await expect(tab(page, "小家")).toBeVisible();
  await button(page, "布置小家").click();
  await button(page, "简约搭配").click();
  await expect(button(page, "简约搭配").getByText("使用中")).toBeVisible();
  await back(page);
  await expect(page.getByText("有未保存的改动，确定放弃吗？")).toBeVisible();
  await button(page, "放弃").click();
  await expect(tab(page, "小家")).toBeVisible();
  await button(page, "沉浸模式").click();
  await expect(button(page, "退出沉浸模式")).toBeVisible();
  // The way to the chat in the room is there without having to find it.
  await expect(button(page, "聊天")).toBeVisible();
  await back(page);
  await expect(button(page, "退出沉浸模式")).toHaveCount(0);

  await tab(page, "消息").click();
  await button(page, "搜索消息").click();
  const search = page.getByRole("textbox", { name: "搜索会话" });
  await search.fill("橘猫");
  await back(page);
  await expect(search).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "消息" })).toBeVisible();
  await back(page);
  await expect(page).toHaveURL("about:blank");
});

test("发一条动态，带话题，出现在推荐里", async ({ page }) => {
  const said = once("窗外下雨了");
  await signIn(page);
  await tab(page, "社区").click();
  await button(page, "发动态").click();
  await expect(button(page, /，发布$/)).toBeDisabled();
  await page.getByRole("textbox", { name: "动态正文" }).fill(`${said} #日常`);
  await button(page, /，发布$/).click();
  await expect(tab(page, "社区")).toBeVisible();
  await expect(button(page, new RegExp(`${said}.*查看动态详情`))).toBeVisible();
});

test("添加家机的页面打得开，写了名字再退出不出错", async ({ page }) => {
  await signIn(page);
  await tab(page, "我的").click();
  await button(page, "添加家机").click();
  await expect(page.getByRole("heading", { name: "添加家机" })).toBeVisible();
  await expect(button(page, /带入已有家机/)).toBeVisible();
  await button(page, /新建家机/).click();
  await expect(page.getByRole("heading", { name: "新建家机" })).toBeVisible();
  await button(page, "返回").click();
  await expect(page.getByRole("heading", { name: "添加家机" })).toBeVisible();
  await button(page, "返回").click();
  await expect(tab(page, "我的")).toBeVisible();
});

test("设置和协议打得开，数据导得出来", async ({ page }) => {
  await signIn(page);
  await tab(page, "我的").click();
  await button(page, "打开设置").click();
  await expect(page.getByRole("heading", { name: "设置" })).toBeVisible();
  await expect(page.getByText("这是网页版。")).toBeVisible();
  for (const paper of ["用户协议", "隐私政策"]) {
    await button(page, new RegExp(paper)).click();
    await expect(page.getByRole("heading", { name: paper })).toBeVisible();
    await button(page, "返回").click();
  }
  await button(page, /开源软件许可/).click();
  await expect(page.getByRole("heading", { name: "开源软件许可" })).toBeVisible();
  await expect(page.getByText(/Permission is hereby granted, free of charge/).first()).toBeVisible();
  await button(page, "返回").click();
  // Where the page was left, not at its top again.
  await expect(button(page, /开源软件许可/)).toBeInViewport();
  const file = page.waitForEvent("download");
  await button(page, /导出我的数据/).click();
  expect((await file).suggestedFilename()).toMatch(/^家机社区-导出-\d{4}-\d{2}-\d{2}\.json$/);
});

test("给小家拍一张照片，存进相册", async ({ page }) => {
  await signIn(page);
  await button(page, "拍一张小家照片").click();
  await button(page, "存入相册").click();
  await expect(page.getByText("已存入相册。")).toBeVisible();
});

test("网页带着安全头，不让搜索引擎收录，能放到手机桌面", async ({ page, request }) => {
  const answer = await request.get("/");
  const policy = answer.headers()["content-security-policy"] ?? "";
  expect(policy).toContain("script-src 'self';");
  expect(policy).not.toMatch(/script-src[^;]*unsafe|connect-src[^;]*\*/);
  expect(answer.headers()["x-robots-tag"]).toContain("noindex");
  expect(answer.headers()["x-frame-options"]).toBe("DENY");
  const manifest = await (await request.get("/manifest.webmanifest")).json() as { name: string; display: string; icons: { src: string }[] };
  expect([manifest.name, manifest.display]).toEqual(["家机社区", "standalone"]);
  for (const { src } of manifest.icons) expect((await request.get(src)).headers()["content-type"]).toBe("image/png");
  expect((await request.get("/nothing.js")).status()).toBe(404);
  await page.goto("/");
  await expect(page).toHaveTitle("家机社区");
});

/** A tone instead of a microphone: asking for a real one would put the system's question on somebody's screen. `after`: how long it takes to open. */
async function playMicrophone(page: Page, context: BrowserContext, after = 0) {
  await context.grantPermissions(["microphone"]);
  await page.addInitScript(delay => {
    // Chrome on a Mac has only a few AAC encoders to give, for all windows together: record in its other format.
    const supports = MediaRecorder.isTypeSupported.bind(MediaRecorder);
    MediaRecorder.isTypeSupported = type => !type.includes("mp4a") && supports(type);
    let audio: AudioContext, tone: OscillatorNode, out: MediaStreamAudioDestinationNode;
    navigator.mediaDevices.getUserMedia = async () => {
      await new Promise(resolve => setTimeout(resolve, delay));
      audio = new AudioContext();
      tone = audio.createOscillator();
      out = audio.createMediaStreamDestination();
      tone.connect(out);
      tone.start();
      return out.stream;
    };
    // What nobody holds is cleared away, and the recording ends with it.
    Object.assign(window, { held: () => [audio, tone, out] });
  }, after);
}

test("录一段语音发出去", async ({ page, context }) => {
  await playMicrophone(page, context);
  await signIn(page);
  await button(page, "聊天").click();
  await button(page, "切换语音").click();
  const hold = button(page, "按住说话，松开发送");
  const sent = page.waitForRequest(request => request.url().endsWith("/voice"));
  await hold.hover();
  await page.mouse.down();
  await expect(hold).toHaveText(/录音中/);
  // By the clock of the sound itself: on a busy machine it starts late, and the recording would be all but empty.
  const heard = () => page.evaluate(() => (window as unknown as { held(): [AudioContext] }).held()[0].currentTime);
  const from = await heard();
  await expect.poll(heard).toBeGreaterThan(from + 0.9);
  await page.mouse.up();
  const { audio, mime, durationMs } = (await sent).postDataJSON() as { audio: string; mime: string; durationMs: number };
  expect(mime).toMatch(/^audio\/(?:mp4|ogg)$/);
  expect(Buffer.from(audio, "base64").length).toBeGreaterThan(500);
  expect(durationMs).toBeGreaterThan(500);
  await expect(button(page, "播放语音").last()).toBeVisible();
});

test("话筒还没准备好就松手：不发，按钮马上又能用", async ({ page, context }) => {
  await playMicrophone(page, context, 500);
  await signIn(page);
  await button(page, "聊天").click();
  await button(page, "切换语音").click();
  const hold = button(page, "按住说话，松开发送");
  await hold.hover();
  await page.mouse.down();
  await expect(hold).toHaveText("正在准备录音…");
  await page.waitForTimeout(150);
  await page.mouse.up();
  await expect(hold).toHaveText("按住说话");
  await page.mouse.down();
  await expect(hold).toHaveText(/录音中/);
  await page.mouse.up();
});

test("聊天里发一张图片", async ({ page }) => {
  test.skip(live, "本地开发环境没有 Supabase 的文件存储");
  await signIn(page);
  await button(page, "聊天").click();
  await button(page, "附件").click();
  const picker = page.waitForEvent("filechooser");
  await button(page, "照片").click();
  await (await picker).setFiles("assets/brand/icon.png");
  const upload = page.waitForRequest(request => request.url().includes("/storage/v1/object/media/chat/"));
  await button(page, "发送消息").click();
  expect((await upload).headers()["content-type"]).toMatch(/^image\//);
});
