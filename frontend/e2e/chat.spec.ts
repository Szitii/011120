import type { Page } from "@playwright/test";
import type { PlatformFeatures, VoiceList } from "../../contracts/chat.ts";
import { API } from "./addresses.ts";
import { back, button, expect, goOffline, live, signIn, tab, test, words } from "./app.ts";
import { CHAT } from "./fake-api.ts";

// The chat where it depends on what was said before, on a slow server or on a broken connection.
test.skip(live, "要服务器给出特定的回答，只能对着假接口跑");

const composer = (page: Page) => page.getByTestId("chat-composer");

/** The messages whose rows are on the screen now, the uppermost first. */
const inView = (page: Page) => page.evaluate(() => [...document.querySelectorAll("[id^=chat-message-anchor]")]
  .map(row => ({ text: row.textContent ?? "", top: row.getBoundingClientRect().top }))
  .filter(row => row.top > 80 && row.top < 700).sort((a, b) => a.top - b.top).map(row => /第 \d+ 句/.exec(row.text)?.[0] ?? row.text));

test("沉浸模式里聊天：看到最近几句，说的话留得住，回复慢也等得到", async ({ page, api }) => {
  api.talked(12);
  api.say("companion", "最新的一句");
  api.replyAfter = 4_000;
  await signIn(page);
  await button(page, "沉浸模式").click();
  await expect(button(page, "退出沉浸模式")).toBeVisible();
  await button(page, "聊天").last().click();
  await expect(words(page, "最新的一句")).toBeVisible();
  for (const [text, count] of [["第 10 句", 1], ["第 9 句", 0], ["第 1 句", 0]] as const) await expect(words(page, text)).toHaveCount(count);
  await expect.poll(() => api.chatLog.readUpTo).toBe("最新的一句");
  await page.getByPlaceholder("和SampleCompanion聊点什么…").fill("在吗");
  await button(page, "发送消息").last().click();
  await expect(words(page, "SampleCompanion正在输入…")).toBeVisible();
  await page.waitForTimeout(2_500);
  await expect(words(page, "在吗")).toBeVisible();
  await expect(words(page, "收到：「在吗」")).toBeVisible();
  await expect(words(page, "SampleCompanion正在输入…")).toHaveCount(0);
  await expect.poll(() => api.chatLog.readUpTo).toBe("收到：「在吗」");
});

test("服务器没有开语音输入：没有话筒；开着才有", async ({ page, api }) => {
  await signIn(page);
  await button(page, "聊天").click();
  await expect(button(page, "切换语音")).toBeVisible();
  api.instead.set("GET /v0/features", { groupChatCreate: false, groupChatSend: false, connections: false, voiceInput: false, version: "0.10.0" } satisfies PlatformFeatures);
  api.instead.set("GET /v0/voices", { items: [], available: false, input: false, own: [], cloning: { available: false, limit: 0 } } satisfies VoiceList);
  await page.reload();
  await button(page, "聊天").click();
  await expect(composer(page)).toBeVisible();
  await expect(button(page, "切换语音")).toHaveCount(0);
});

test("第一次读取还没回来就发了一句：回复照样等得到", async ({ page, api }) => {
  api.talked(3);
  await signIn(page);
  let answer!: () => void;
  api.late.set(`GET /v0/chats/${CHAT}`, new Promise<void>(resolve => { answer = resolve; }));
  await button(page, "聊天").click();
  await composer(page).fill("在吗");
  await button(page, "发送消息").click();
  await expect.poll(() => api.chatLog.said[0]).toBe("在吗");
  await page.waitForTimeout(1_000);
  answer();
  await expect(words(page, "收到：「在吗」")).toBeVisible();
  await expect.poll(() => api.chatLog.readUpTo).toBe("收到：「在吗」");
});

test("点几百条以前的引用，翻到那一句", async ({ page, api }) => {
  test.setTimeout(60_000);
  const old = api.talked(500)[99]!;
  api.say("companion", `我也记得\n\n[011120 引用 v1] ${JSON.stringify([old.id, "我", "那时候说的"])}`);
  await signIn(page);
  await button(page, "聊天").click();
  await button(page, "定位引用的原消息").click();
  await expect(page.getByText(/^正在找这条消息/)).toBeVisible();
  await expect.poll(() => inView(page), { timeout: 30_000 }).toContain("第 100 句");
});

test("找引用的那一句时去了别的页面：不在后面接着翻，回来再点接着找", async ({ page, api }) => {
  test.setTimeout(60_000);
  const old = api.talked(900)[99]!;
  api.say("companion", `我也记得\n\n[011120 引用 v1] ${JSON.stringify([old.id, "我", "那时候说的"])}`);
  await signIn(page);
  await button(page, "聊天").click();
  await expect(button(page, "定位引用的原消息")).toBeVisible();
  const pages: string[] = [];
  const older = (url: URL) => url.pathname === `/v0/chats/${CHAT}` && url.searchParams.has("cursor");
  await page.route(older, async route => {
    pages.push(route.request().url());
    await new Promise(resolve => setTimeout(resolve, 200));
    await route.fallback();
  });
  await button(page, "定位引用的原消息").click();
  await expect(page.getByText(/^正在找这条消息，/)).toBeVisible();
  await button(page, "聊天设置").click();
  await expect(button(page, "聊天设置")).toHaveCount(0);
  await page.waitForTimeout(500);
  const read = pages.length;
  await page.waitForTimeout(1_500);
  expect(pages.length).toBe(read);
  await page.unroute(older);
  await back(page);
  await button(page, "定位引用的原消息").click();
  await expect.poll(() => inView(page), { timeout: 30_000 }).toContain("第 100 句");
});

async function choosePhoto(page: Page) {
  await button(page, "附件").click();
  const picker = page.waitForEvent("filechooser");
  await button(page, "照片").click();
  await (await picker).setFiles("assets/brand/icon.png");
  await expect(button(page, "删除图片 1")).toBeVisible();
}

test("去设置看一眼再回来：还在刚才看的地方，选好的图也在", async ({ page, api }) => {
  api.talked(200);
  await signIn(page);
  await button(page, "聊天").click();
  await expect(words(page, "第 200 句")).toBeVisible();
  await choosePhoto(page);
  await page.mouse.move(195, 400);
  await expect(async () => {
    await page.mouse.wheel(0, -900);
    await expect.poll(() => inView(page), { timeout: 200 }).toContain("第 120 句");
  }).toPass();
  await page.waitForTimeout(500);
  const before = await inView(page);
  const reads = () => api.asked.filter(asked => asked === `GET /v0/chats/${CHAT}`).length;
  await button(page, "聊天设置").click();
  await expect(button(page, "聊天设置")).toHaveCount(0);
  const read = reads();
  await back(page);
  await expect(button(page, "删除图片 1")).toBeVisible();
  expect(await inView(page)).toEqual(before);
  await expect.poll(reads).toBeGreaterThan(read);
  expect(await inView(page)).toEqual(before);
});

test("开着表情去设置再回来：按返回先收起表情，再按才离开聊天", async ({ page, api }) => {
  api.talked(1);
  await signIn(page);
  await button(page, "聊天").click();
  await button(page, "表情").click();
  await expect(button(page, "切换到键盘")).toBeVisible();
  await button(page, "聊天设置").click();
  await expect(button(page, "聊天设置")).toHaveCount(0);
  await back(page);
  await expect(button(page, "切换到键盘")).toBeVisible();
  await back(page);
  await expect(button(page, "表情")).toBeVisible();
  await expect(composer(page)).toBeVisible();
  await back(page);
  await expect(tab(page, "小家")).toBeVisible();
});

test("查找几百条以前的一句话：一直翻到为止，点开就在那一句", async ({ page, api }) => {
  test.setTimeout(60_000);
  api.talked(400)[99]!.body = "我们说好春天去看樱花";
  await signIn(page);
  await tab(page, "消息").click();
  await button(page, "打开 SampleCompanion 的会话").click();
  await expect(words(page, "第 400 句")).toBeVisible();
  await button(page, "聊天设置").click();
  await button(page, /查找聊天记录/).click();
  const search = page.getByRole("textbox", { name: "搜索聊天记录" });
  await search.fill("樱花");
  const found = page.getByRole("button", { name: /我们说好春天去看/ });
  await expect(found).toBeVisible();
  await expect(button(page, "继续查找更早记录")).toBeVisible();
  await search.fill("没有说过的话");
  await expect(page.getByText("未找到匹配的聊天记录")).toBeVisible();
  await search.fill("樱花");
  await found.click();
  await expect.poll(async () => (await inView(page)).some(text => text.includes("樱花")), { timeout: 30_000 }).toBe(true);
});

test("查找可以停下，停下后接着找；点开结果，选好的图还在", async ({ page, api }) => {
  api.talked(200);
  await signIn(page);
  await button(page, "聊天").click();
  await expect(words(page, "第 200 句")).toBeVisible();
  await choosePhoto(page);
  await button(page, "聊天设置").click();
  await button(page, /查找聊天记录/).click();
  let answer!: () => void;
  api.late.set(`GET /v0/chats/${CHAT}`, new Promise<void>(resolve => { answer = resolve; }));
  await page.getByRole("textbox", { name: "搜索聊天记录" }).fill("第 3 句");
  await button(page, "停止").click();
  answer();
  await expect(button(page, "停止")).toHaveCount(0);
  await button(page, "继续查找更早记录").click();
  await page.getByRole("button", { name: /第 3 句/ }).click();
  await expect.poll(() => inView(page), { timeout: 15_000 }).toContain("第 3 句");
  await expect(button(page, "删除图片 1")).toBeVisible();
});

test("服务器收到了、回答丢了：同一句话只有一条，也没有失败的标记", async ({ page, api, problems }) => {
  api.talked(1);
  await signIn(page);
  await button(page, "聊天").click();
  await expect(words(page, "第 1 句")).toBeVisible();
  api.lost.add(`POST /v0/chats/${CHAT}/messages`);
  await composer(page).fill("我今天有点难过");
  await button(page, "发送消息").click();
  await expect(words(page, "收到：「我今天有点难过」")).toBeVisible({ timeout: 20_000 });
  await expect(words(page, "我今天有点难过")).toHaveCount(1);
  await expect(button(page, "处理发送失败的消息")).toHaveCount(0);
  expect(api.chatLog.said.filter(body => body === "我今天有点难过")).toHaveLength(1);
  problems.length = 0;
});

test("服务器收到了、回答一直不来：读到那句以后只显示一条", async ({ page, api }) => {
  api.talked(1);
  await signIn(page);
  await button(page, "聊天").click();
  await expect(words(page, "第 1 句")).toBeVisible();
  api.late.set(`POST /v0/chats/${CHAT}/messages`, new Promise(() => {}));
  await composer(page).fill("在吗");
  await button(page, "发送消息").click();
  await expect(words(page, "收到：「在吗」")).toBeVisible({ timeout: 20_000 });
  await expect(words(page, "在吗")).toHaveCount(1);
});

test("发完马上关掉 App，再打开：同一句话只有一条", async ({ page, api }) => {
  api.talked(1);
  await signIn(page);
  await button(page, "聊天").click();
  await expect(words(page, "第 1 句")).toBeVisible();
  api.late.set(`POST /v0/chats/${CHAT}/messages`, new Promise(() => {}));
  await composer(page).fill("发完就关掉");
  await button(page, "发送消息").click();
  await expect.poll(() => api.chatLog.said).toContain("发完就关掉");
  await page.reload();
  await button(page, "聊天").click();
  await expect(words(page, "收到：「发完就关掉」")).toBeVisible();
  await expect(words(page, "发完就关掉")).toHaveCount(1);
  await expect(button(page, "处理发送失败的消息")).toHaveCount(0);
});

test("打了一半的字，重新打开 App 还在；发出去以后就没有了", async ({ page, api }) => {
  api.talked(1);
  await signIn(page);
  await button(page, "聊天").click();
  await composer(page).fill("写了很久还没发出去的一大段话");
  await page.waitForTimeout(800);
  await page.reload();
  await button(page, "聊天").click();
  await expect(composer(page)).toHaveValue("写了很久还没发出去的一大段话");
  await button(page, "发送消息").click();
  await expect(words(page, "收到：「写了很久还没发出去的一大段话」")).toBeVisible();
  await page.waitForTimeout(800);
  await page.reload();
  await button(page, "聊天").click();
  await expect(words(page, "写了很久还没发出去的一大段话")).toBeVisible();
  await expect(composer(page)).toHaveValue("");
});

test("免费回复用完：写清几点恢复、这之前还能做什么，换了接入方式可以马上再请求；用量页写着还剩几次", async ({ page, api }) => {
  api.talked(1);
  Object.assign(api.say("companion", ""), { status: "FAILED", body: null, failure: "QUOTA", retryable: true });
  const resetsAt = new Date((Math.floor(Date.now() / 86_400_000) + 1) * 86_400_000).toISOString();
  api.instead.set("GET /v0/wallet", { enabled: false, daily: { usedCalls: 188, maxCalls: 200, resetsAt } });
  await signIn(page);
  await button(page, "聊天").click();
  await expect(page.getByText(/^今天的免费回复用完了，(今天|明天) 08:00 恢复。在这之前，聊天记录、日记和社区都照常能看，设好的提醒也会到点发。$/)).toBeVisible();
  const asked = page.waitForRequest(request => request.method() === "POST" && request.url().endsWith("/retry"));
  await button(page, "重新请求回复").click();
  await asked;
  await button(page, "聊天设置").click();
  await button(page, /用量/).click();
  await expect(page.getByText("12 / 200")).toBeVisible();
});

/** A tone instead of a microphone; and Chrome on a Mac has only a few AAC encoders for all windows together. */
async function fakeMicrophone(page: Page) {
  await page.context().grantPermissions(["microphone"]);
  await page.addInitScript(() => {
    const supports = MediaRecorder.isTypeSupported.bind(MediaRecorder);
    MediaRecorder.isTypeSupported = type => !type.includes("mp4a") && supports(type);
    let audio: AudioContext, tone: OscillatorNode, out: MediaStreamAudioDestinationNode;
    navigator.mediaDevices.getUserMedia = async () => {
      audio = new AudioContext();
      tone = audio.createOscillator();
      out = audio.createMediaStreamDestination();
      tone.connect(out);
      tone.start();
      return out.stream;
    };
    Object.assign(window, { held: () => [audio, tone, out] });
  });
}

test("按住说话上滑再松手，这段录音不发出去；手指晃一下照常发出，只有一条；键盘按住空格也能说", async ({ page, api }) => {
  await fakeMicrophone(page);
  await signIn(page);
  await button(page, "聊天").click();
  await button(page, "切换语音").click();
  const hold = button(page, "按住说话，松开发送");
  const sent = () => api.asked.filter(asked => asked.endsWith("/voice")).length;
  const middle = async () => { const box = (await hold.boundingBox())!; return [box.x + box.width / 2, box.y + box.height / 2] as const; };

  await hold.hover();
  await page.mouse.down();
  await expect(hold).toHaveText(/录音中/);
  await page.waitForTimeout(500);
  let [x, y] = await middle();
  await page.mouse.move(x, y - 60, { steps: 8 });
  await expect(hold).toHaveText("松手取消");
  await page.mouse.up();
  await expect(hold).toHaveText("按住说话");
  expect(sent()).toBe(0);

  await hold.hover();
  await page.mouse.down();
  await expect(hold).toHaveText(/录音中/);
  [x, y] = await middle();
  await page.mouse.move(x + 2, y - 3);
  await page.waitForTimeout(700);
  expect(sent()).toBe(0);
  await page.mouse.up();
  await expect(button(page, "播放语音")).toBeVisible();
  expect(sent()).toBe(1);

  await expect(hold).toHaveText("按住说话");
  await hold.focus();
  await page.keyboard.down("Space");
  await expect(hold).toHaveText(/录音中/);
  await page.waitForTimeout(500);
  await page.keyboard.up("Space");
  await expect.poll(sent).toBe(2);
});

test("会话读不到了，点「重新加载」：像刚打开一样，表情面板收着，写到一半的字还在", async ({ page, api }) => {
  api.talked(3);
  await signIn(page);
  await button(page, "聊天").click();
  await expect(words(page, "第 3 句")).toBeVisible();
  await composer(page).fill("写到一半");
  await button(page, "表情").click();
  await expect(button(page, "切换到键盘")).toBeVisible();
  api.instead.set(`GET /v0/chats/${CHAT}`, 404);
  await expect(button(page, "重新加载")).toBeVisible({ timeout: 20_000 });
  await expect(words(page, "第 3 句")).toHaveCount(0);
  api.instead.clear();
  await button(page, "重新加载").click();
  await expect(words(page, "第 3 句")).toBeVisible();
  await expect(button(page, "重新加载")).toHaveCount(0);
  await expect(button(page, "表情")).toBeVisible();
  await expect(composer(page)).toHaveValue("写到一半");
});

/** How many rows were drawn again since the last time it was asked: React gives an element new props each time, and none to one it leaves alone. */
const drawnAgain = (page: Page) => page.evaluate(() => {
  const now = new Map([...document.querySelectorAll("[id^=chat-message-anchor]")].map(row => [row.id,
    (row as unknown as Record<string, object>)[Object.keys(row).find(name => name.startsWith("__reactProps$"))!]]));
  const memory = window as unknown as { rowsBefore?: typeof now }, before = memory.rowsBefore;
  memory.rowsBefore = now;
  return before ? [...now].filter(([id, props]) => before.has(id) && before.get(id) !== props).length : -1;
});

test("写字、发一句、收一句，都不把已经在那儿的消息重画一遍", async ({ page, api }) => {
  api.talked(20);
  await signIn(page);
  await button(page, "聊天").click();
  await expect(words(page, "第 20 句")).toBeVisible();
  await expect.poll(() => api.chatLog.readUpTo).toBe("第 20 句");
  await page.waitForTimeout(1_000);
  expect(await drawnAgain(page)).toBe(-1);
  await composer(page).fill("再说一句");
  await expect(button(page, "发送消息")).toBeVisible();
  expect(await drawnAgain(page)).toBe(0);
  await button(page, "发送消息").click();
  await expect(words(page, "收到：「再说一句」")).toBeVisible();
  // At most the one that was the newest: it can be one block with the next.
  expect(await drawnAgain(page)).toBeLessThanOrEqual(1);
});

test("断网一阵再恢复：开着的聊天十几秒内自己就有新消息", async ({ page, api, problems }) => {
  test.setTimeout(90_000);
  api.talked(1);
  await signIn(page);
  await button(page, "聊天").click();
  await expect(words(page, "第 1 句")).toBeVisible();
  const online = await goOffline(page);
  await page.waitForTimeout(30_000);
  api.say("companion", "我在这里等你");
  await online();
  // Nothing tells the app that the network is back: it asks every 15 seconds, and the first answer wakes the rest.
  await expect(words(page, "我在这里等你")).toBeVisible({ timeout: 17_000 });
  problems.length = 0;
});
