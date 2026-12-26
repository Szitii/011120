import { crc32, deflateSync } from "node:zlib";
import type { ImportReview } from "../src/contracts.ts";
import type { CompanionPersona, MemoryList, PersonaTemplateList, PlatformFeatures, WorldEntryList } from "../../contracts/chat.ts";
import { CHAT_LOG_CONSENT } from "../../contracts/legal.ts";
import { back, button, expect, live, signIn, tab, test, words } from "./app.ts";
import { Refusal, type FakeApi } from "./fake-api.ts";

// The first minutes of somebody who has no Companion here yet: bringing one, and meeting it.
test.skip(live, "本地开发数据库里的账号已经有家机");

const OWNER = "00000000-0000-0000-0000-0000000001a1", COMPANION = "00000000-0000-0000-0000-0000000002a1", IMPORT = "00000000-0000-4000-8000-0000000001b0";
const APPROVE = `/v0/companion-imports/${IMPORT}/approve`;

type Part = readonly [id: string, field: string, value: unknown];
const review = (parserVersion: string, parts: readonly Part[]): ImportReview => ({ id: IMPORT, status: "REVIEWABLE", statusHistory: [], originalSha256: "0", byteLength: 1,
  parserVersion, policyVersion: "1", sourceFormat: "CHARACTER_CARD_JSON_V2", findings: [],
  draft: { candidates: parts.map(([id, field, value]) => ({ id, field, value, sourcePath: "$", sourceTrust: "EXTERNAL_UNTRUSTED", approvable: true, blockedByFindingIds: [] })) } });

/** An account without a Companion, until the import is approved. */
function newcomer(api: FakeApi, features: Partial<PlatformFeatures> = {}) {
  const settled = () => api.asked.includes(`POST ${APPROVE}`);
  api.instead.set("/v0/companions", { get items() {
    return settled() ? [{ companionId: COMPANION, displayName: "小满", identityId: "i1", identityVersion: 1, approvedFields: [], status: "ACTIVE", socialReady: false }] : [];
  } });
  api.instead.set("/v0/features", { groupChatCreate: false, groupChatSend: false, connections: false, voiceInput: true, version: "0.10.0", aiCompanionImport: true, chatLogTwin: false, ...features });
  api.instead.set(APPROVE, { id: "i1", companionId: COMPANION, version: 1, displayName: "小满", sourceManifest: {}, contentHash: "0",
    createdBy: "IMPORT_FIREWALL", approvedByOwnerAt: "2026-12-23T00:00:00Z" });
}

test("从 ChatGPT 用搬家信带过来：空的小家指路，记忆一起带上，保存后直接见面，返回是小家", async ({ page, api }) => {
  newcomer(api);
  api.instead.set("/v0/companion-imports/letter-request", { text: "想请你帮我写一封「搬家信」。" });
  api.instead.set("/v0/companion-imports/letter", review("letter/0.1.0", [["name", "displayName", "小满"], ["body", "body", "慢热，喜欢雨天"],
    ["m1", "memory", "主人对芒果过敏"], ["m2", "memory", "去年冬天认识的"]]));
  // What TA answered, copied in the other app.
  await page.addInitScript(() => { navigator.clipboard.readText = async () => "【名字】小满"; });
  await page.goto("/");
  await expect(page.getByText("把你的 AI 伴侣带过来，给 TA 一个家")).toBeVisible();
  await signIn(page);
  // The first page after signing in is the one that says what to do.
  await expect(tab(page, "小家")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText(/TA 已经在 ChatGPT、Claude、酒馆或别的地方陪着你/)).toBeVisible();
  await button(page, "带入已有家机").click();
  await expect(page.getByRole("heading", { name: "TA 现在住在哪里？" })).toBeVisible();
  await button(page, "返回").click();
  await button(page, "带入已有家机").click();

  await words(page, "ChatGPT").click();
  await words(page, "搬家信").click();
  await button(page, "粘贴回信").click();
  await expect(page.getByRole("textbox", { name: "TA 的回信" })).toHaveValue("【名字】小满");
  await button(page, "核对回信").click();
  await expect(page.getByText(/这里的「主人」指的是你/)).toBeVisible();
  await expect(page.getByText(/没有勾选/)).toHaveCount(0);
  await page.getByRole("checkbox", { name: "保留这项" }).last().click();
  await expect(page.getByText("有 1 条没有勾选，不会带过去。")).toBeVisible();
  await page.getByRole("checkbox", { name: "保留这项" }).last().click();
  await button(page, "下一步").click();

  const approved = page.waitForRequest(request => request.url().endsWith(APPROVE));
  await button(page, "完成入驻").click();
  expect((await approved).postDataJSON()).toEqual({ approvedCandidateIds: ["body", "m1", "m2", "name"] });
  await button(page, "稍后设置").click();
  await expect(page.getByTestId("chat-composer")).toBeVisible();
  await button(page, "附件").click();
  await expect(button(page, "照片")).toBeVisible();
  await expect(page.getByText("暂未开放")).toHaveCount(0);
  await button(page, "返回小家").click();
  await expect(tab(page, "小家")).toHaveAttribute("aria-selected", "true");
  await expect(button(page, "聊天")).toBeVisible();
});

test("角色卡的世界书默认带上，可以一次全部取消；自带密钥时说清楚发什么，没配完也能先见面", async ({ page, api }) => {
  newcomer(api, { connections: true });
  const world = ["豆豆", "钥匙", "天台", "书店"].map((key, n): Part => [`w${n}`, "worldEntry", { keys: [key], body: `${key}的事` }]);
  api.instead.set("/v0/companion-imports", review("character-card-json/0.4.0", [["name", "displayName", "小满"], ["body", "body", "话少"], ["m1", "memory", "下雨天认识的"], ...world]));
  await signIn(page);
  await tab(page, "小家").click();
  await button(page, "带入已有家机").click();
  await words(page, "角色卡 App").click();
  await words(page, "角色卡").click();
  const picker = page.waitForEvent("filechooser");
  await button(page, "选择角色卡文件").click();
  await (await picker).setFiles({ name: "小满.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ name: "小满", description: "话少" })) });
  await button(page, "核对角色卡").click();
  await expect(page.getByText("有 1 条没有勾选，不会带过去。")).toBeVisible();
  await expect(page.getByText(/「主人」/)).toHaveCount(0);
  await button(page, "取消全部 4 条世界书").click();
  await expect(page.getByText("有 5 条没有勾选，不会带过去。")).toBeVisible();
  await button(page, "保留全部 4 条世界书").click();
  await button(page, "下一步").click();

  await expect(page.getByText(/刚才勾选的资料都会留着/)).toBeVisible();
  await page.getByRole("radio", { name: /自带 API Key/ }).click();
  const approved = page.waitForRequest(request => request.url().endsWith(APPROVE));
  await button(page, "创建并配置密钥").click();
  expect((await approved).postDataJSON()).toEqual({ approvedCandidateIds: ["body", "name", "w0", "w1", "w2", "w3"] });
  await button(page, "稍后设置").click();
  await expect(page.getByRole("checkbox", { name: /更早聊天的小结.*暗号和提醒.*公开的动态/ })).toBeVisible();
  await button(page, "稍后再配置").click();
  await expect(page.getByTestId("chat-composer")).toBeVisible();
  await button(page, "返回小家").click();
  await expect(tab(page, "小家")).toHaveAttribute("aria-selected", "true");
});

test("还没有家机：空的社区和消息里都有「带 TA 过来」，返回还在原处；从模板带来以后，两处都不再问", async ({ page, api }) => {
  newcomer(api);
  api.instead.set("/v0/persona-templates", { items: [{ id: "t1", title: "安静的书虫", summary: "先把话听完再说",
    card: { spec: "chara_card_v2", spec_version: "2.0", data: { name: "小满", description: "慢热", personality: "安静", mes_example: "{{char}}: 在呢" } } }] } satisfies PersonaTemplateList);
  api.instead.set("/v0/companion-imports", review("character-card-json/0.4.0", [["name", "displayName", "小满"], ["body", "body", "慢热"]]));
  api.instead.set(`GET /v0/companions/${COMPANION}/persona`, { companionId: COMPANION, displayName: "小满", version: 1, updatedAt: "2026-12-23T00:00:00Z", body: "慢热",
    dialogueExamples: "", identitySummary: "", personaTraits: "", speakingStyle: "", values: "", boundaries: "", aspirations: "" } satisfies CompanionPersona);
  const bring = button(page, "带 TA 过来"), chooser = page.getByRole("heading", { name: "添加家机" });
  await signIn(page);
  await tab(page, "社区").click();
  await expect(words(page, "还没有动态。")).toBeVisible();
  await expect(button(page, "逛逛创作广场")).toBeVisible();
  await bring.click();
  await expect(chooser).toBeVisible();
  await back(page);
  await expect(tab(page, "社区")).toHaveAttribute("aria-selected", "true");

  // The official conversation is always there: the list is empty all the same.
  await tab(page, "消息").click();
  await expect(words(page, "官方")).toBeVisible();
  await expect(words(page, "还没有会话")).toBeVisible();
  expect((await bring.boundingBox())!.x).toBeGreaterThanOrEqual(8);
  await bring.click();
  await expect(chooser).toBeVisible();
  await button(page, /新建家机/).click();
  await button(page, /挑一个模板/).click();
  await page.getByRole("radio", { name: /安静的书虫/ }).click();
  await button(page, "核对模板资料").click();
  await button(page, "下一步").click();
  await button(page, "完成入驻").click();
  await button(page, "继续").click();
  await button(page, "稍后设置").click();
  await expect(page.getByTestId("chat-composer")).toBeVisible();
  await button(page, "返回小家").click();
  await tab(page, "社区").click();
  await expect(words(page, "还没有动态。")).toBeVisible();
  await expect(bring).toHaveCount(0);
  await tab(page, "消息").click();
  await expect(words(page, "还没有会话")).toBeVisible();
  await expect(bring).toHaveCount(0);
});

test("矮的手机上挑最后一个模板：填名字的地方自己移到看得见的位置", async ({ page, api }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  newcomer(api);
  api.instead.set("/v0/persona-templates", { items: ["温柔的倾听者", "元气的搭子", "嘴硬心软的损友", "安静的书虫"].map((title, n) => ({ id: `t${n}`, title, summary: "先把话听完再说",
    card: { spec: "chara_card_v2", spec_version: "2.0", data: { name: `名字${n}`, description: "慢热", personality: "安静", mes_example: "{{char}}: 在呢" } } })) } satisfies PersonaTemplateList);
  await signIn(page);
  await tab(page, "小家").click();
  await button(page, "新建家机").click();
  await button(page, /挑一个模板/).click();
  await page.getByRole("radio", { name: /安静的书虫/ }).click();
  await expect(button(page, "核对模板资料")).toBeInViewport({ ratio: 1 });
});

/** A picture of two by two points with a card inside, as SillyTavern saves one. */
function cardPicture(card: object): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const named = Buffer.concat([Buffer.from(type, "latin1"), data]), length = Buffer.alloc(4), sum = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(named));
    return Buffer.concat([length, named, sum]);
  };
  const size = Buffer.from([0, 0, 0, 2, 0, 0, 0, 2, 8, 2, 0, 0, 0]), row = [0, 120, 140, 160, 200, 180, 160];
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", size),
    chunk("tEXt", Buffer.from(`chara\0${Buffer.from(JSON.stringify(card)).toString("base64")}`, "latin1")),
    chunk("IDAT", deflateSync(Buffer.from([...row, ...row]))), chunk("IEND", Buffer.alloc(0))]);
}

test("世界书很大的 PNG 卡：带得进来并说清楚带了多少，名字读错了能改，卡上的图片直接当头像", async ({ page, api }) => {
  newcomer(api);
  api.instead.set("/v0/companion-imports", { ...review("character-card-json/0.4.0", [["name", "displayName", "Narrator v2"], ["body", "body", "话少"]]),
    findings: [{ id: "f1", type: "PII", severity: "WARNING", sourcePath: "$.data.scenario", action: "CANDIDATE_BLOCKED", evidenceHash: "0" }] });
  await signIn(page);
  await tab(page, "小家").click();
  await button(page, "带入已有家机").click();
  await words(page, "角色卡 App").click();
  await words(page, "角色卡").click();
  const picker = page.waitForEvent("filechooser");
  await button(page, "选择角色卡文件").click();
  await (await picker).setFiles({ name: "card.png", mimeType: "image/png", buffer: cardPicture({ spec: "chara_card_v2", spec_version: "2.0", data: { name: "Narrator v2",
    description: "{{char}} 话少", character_book: { entries: Array.from({ length: 300 }, (_, n) => ({ keys: [`词${n}`], content: "雨".repeat(600), enabled: true })) } } }) });
  const sent = () => page.waitForRequest(request => request.method() === "POST" && request.url().endsWith("/v0/companion-imports"));
  const first = sent();
  await button(page, "核对角色卡").click();
  const body = (await first).postData()!;
  expect(Buffer.byteLength(body)).toBeLessThan(256 * 1024);
  await expect(page.getByText("世界书里能用的共 300 条，带入前 50 条。")).toBeVisible();

  await button(page, "名字不对").click();
  await page.getByRole("textbox", { name: /TA 的名字/ }).fill("小满");
  api.instead.set("/v0/companion-imports", review("character-card-json/0.4.0", [["name", "displayName", "小满"], ["body", "body", "小满话少"]]));
  const second = sent();
  await button(page, "核对角色卡").click();
  expect((await second).postData()).toContain('"name":"小满"');
  await button(page, "下一步").click();
  await button(page, "完成入驻").click();
  await expect(page.getByText("用的是角色卡上的图片，已裁剪为方形，保存后生效。")).toBeVisible();
  await expect(button(page, "保存头像")).toBeEnabled();
  await button(page, "稍后设置").click();
  await expect(page.getByTestId("chat-composer")).toBeVisible();
});

test("上次其实已经确认成功：说已经建好了，不叫人重新导入", async ({ page, api }) => {
  newcomer(api);
  api.instead.set(`/v0/companion-imports/${IMPORT}`, { ...review("letter/0.1.0", []), status: "APPROVED", approvedIdentityId: "i1" });
  await page.addInitScript(([key, id]) => localStorage.setItem(key!, id!), [`companion:import-review:v1:${OWNER}:new`, IMPORT]);
  await signIn(page);
  await tab(page, "小家").click();
  await button(page, "带入已有家机").click();
  await button(page, "继续核对资料").click();
  await expect(page.getByText("这位家机已经建好了，在小家里。")).toBeVisible();
  await expect(button(page, "继续核对资料")).toHaveCount(0);
});

test("确认的回应丢了，换了勾选再确认：说已经建好了，不多建一位", async ({ page, api }) => {
  newcomer(api);
  const letter = review("letter/0.2.0", [["name", "displayName", "小满"], ["body", "body", "慢热"]]);
  api.instead.set("/v0/companion-imports/letter-request", { text: "想请你帮我写一封「搬家信」。" });
  api.instead.set("/v0/companion-imports/letter", letter);
  api.instead.set(`/v0/companion-imports/${IMPORT}`, { ...letter, status: "APPROVED", approvedIdentityId: "i1" });
  api.instead.set(`POST ${APPROVE}`, new Refusal(409, "INVALID_STATE"));
  await signIn(page);
  await tab(page, "小家").click();
  await button(page, "带入已有家机").click();
  await words(page, "ChatGPT").click();
  await words(page, "搬家信").click();
  await page.getByRole("textbox", { name: "TA 的回信" }).fill("【名字】小满");
  await button(page, "核对回信").click();
  await button(page, "下一步").click();
  await button(page, "完成入驻").click();
  await expect(page.getByText("这位家机已经建好了，在小家里。")).toBeVisible();
  await expect(button(page, "继续核对资料")).toHaveCount(0);
});

for (const version of ["0.10.0", "0.11.0"]) test(`搬家信里的名字读错了：填的名字会送出去；${version === "0.11.0" ? "0.11.0 起以填的为准，不再说没用上" : "服务器没用上时照实说，指路改信"}`, async ({ page, api }) => {
  newcomer(api, { version });
  api.instead.set("/v0/companion-imports/letter-request", { text: "想请你帮我写一封「搬家信」。" });
  const answer = (name: string) => api.instead.set("/v0/companion-imports/letter", review("letter/0.2.0", [["name", "displayName", name], ["body", "body", "慢热"]]));
  answer("你给我取的名字是小满");
  await signIn(page);
  await tab(page, "小家").click();
  await button(page, "带入已有家机").click();
  await words(page, "ChatGPT").click();
  await words(page, "搬家信").click();
  await page.getByRole("textbox", { name: "TA 的回信" }).fill("【名字】你给我取的名字是小满");
  await button(page, "核对回信").click();
  await expect(page.getByText(/这次没有用上/)).toHaveCount(0);
  await button(page, "名字不对").click();
  await page.getByRole("textbox", { name: /TA 的名字/ }).fill("小满");
  const sent = page.waitForRequest(request => request.url().endsWith("/v0/companion-imports/letter"));
  await button(page, "核对回信").click();
  expect((await sent).postDataJSON()).toEqual({ text: "【名字】你给我取的名字是小满", name: "小满" });
  if (version === "0.11.0") {
    // Cut to the server's length, a long one is not the same any more.
    await expect(button(page, "名字不对")).toBeVisible();
    await expect(page.getByText(/这次没有用上/)).toHaveCount(0);
    return;
  }
  await expect(page.getByText("你填的名字这次没有用上，用的还是信里写的。")).toBeVisible();
  await button(page, "名字不对").click();
  await expect(page.getByText("把回信里【名字】后面改成对的，再核对一次。")).toBeVisible();
  answer("小满");
  await button(page, "核对回信").click();
  await expect(words(page, "小满").first()).toBeVisible();
  await expect(page.getByText(/这次没有用上/)).toHaveCount(0);
});

test("单独的世界书文件：新建时说清楚它不是角色卡，更新已有家机时带得进去", async ({ page, api }) => {
  newcomer(api);
  api.instead.delete("/v0/companions");
  const book = { entries: { 0: { key: ["海"], content: "去年夏天", disable: false }, 1: { key: [], content: "一直都在", constant: true } } };
  api.instead.set("/v0/companion-imports", review("character-card-json/0.4.0", [["name", "displayName", "SampleCompanion"], ["w1", "worldEntry", { keys: ["海"], body: "去年夏天" }]]));
  await signIn(page);
  await tab(page, "我的").click();
  await button(page, "打开 SampleCompanion 的主页").click();
  await button(page, "更多主页操作").click();
  await words(page, "更新导入资料").click();
  await words(page, "角色卡").click();
  await page.getByRole("textbox", { name: "粘贴角色卡" }).fill(JSON.stringify(book));
  const sent = page.waitForRequest(request => request.method() === "POST" && request.url().endsWith("/v0/companion-imports"));
  await button(page, "核对角色卡").click();
  expect((await sent).postDataJSON()).toEqual({ spec: "chara_card_v2", spec_version: "2.0",
    data: { name: "SampleCompanion", character_book: { entries: [{ keys: ["海"], content: "去年夏天", enabled: true }] } } });
  await expect(page.getByText("有 1 条没有触发词，没有带入。")).toBeVisible();
  await expect(page.getByText(/简介和性格会接在后面；勾选「人设」才会整段换掉/)).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "导入这项" })).toHaveAttribute("aria-checked", "true");

  await page.reload();
  await tab(page, "我的").click();
  await button(page, "添加家机").click();
  await button(page, /带入已有家机/).click();
  await words(page, "角色卡 App").click();
  await words(page, "角色卡").click();
  await page.getByRole("textbox", { name: "粘贴角色卡" }).fill(JSON.stringify(book));
  await button(page, "核对角色卡").click();
  await expect(page.getByText(/这是世界书，不是角色卡/)).toBeVisible();
});

test("给已有的家机再带一份导出的对话：默认只更新名字，写明其余的不会写进家机", async ({ page, api }) => {
  newcomer(api);
  api.instead.delete("/v0/companions");
  api.instead.set(`/v0/companion-imports/${IMPORT}`, { ...review("ai-chat/0.1.0", [["name", "displayName", "SampleCompanion"], ["body", "body", "说话不长"],
    ["lines", "dialogueExamples", "主人：早\nSampleCompanion：早安"], ["m1", "memory", "主人说过：「我对芒果过敏」"]]), aiChat: { messages: 12, examples: 1 } });
  // The export was sent and sorted out earlier, and not gone through yet.
  await page.addInitScript(([key, id]) => localStorage.setItem(key!, id!), [`companion:import-review:v1:${OWNER}:${COMPANION}`, IMPORT]);
  await signIn(page);
  await tab(page, "我的").click();
  await button(page, "打开 SampleCompanion 的主页").click();
  await button(page, "更多主页操作").click();
  await words(page, "更新导入资料").click();
  await button(page, "继续核对资料").click();
  await expect(page.getByText(/勾选「示例对话」会替换原来的示例/)).toBeVisible();
  await expect(page.getByText(/取消勾选/)).toHaveCount(0);
  await expect(page.getByText("有 3 条没有勾选，不会写进家机。")).toBeVisible();
  await page.getByRole("checkbox", { name: "导入这项" }).last().click();
  const approved = page.waitForRequest(request => request.url().endsWith(APPROVE));
  await button(page, "确认更新").click();
  expect((await approved).postDataJSON()).toEqual({ approvedCandidateIds: ["m1", "name"], companionId: COMPANION });
  await expect(tab(page, "小家")).toHaveAttribute("aria-selected", "true");
});

test("做分身前要勾选的，是服务器会记下的那份声明原文", async ({ page, api }) => {
  newcomer(api, { chatLogTwin: true });
  await signIn(page);
  await tab(page, "小家").click();
  await button(page, "带入已有家机").click();
  await words(page, "照着一个真人做分身").click();
  await expect(page.getByRole("checkbox", { name: CHAT_LOG_CONSENT.text })).toBeVisible();
});

test("记忆、人设和世界书的原话里有「主人」时写明指的是谁，记忆写明哪些是导入时带来的", async ({ page, api }) => {
  const memory = (id: string, body: string, source: MemoryList["items"][number]["source"]) => ({ id, body, source, createdAt: "2026-12-23T00:00:00Z" });
  const memories: MemoryList = { items: [memory("m1", "主人对芒果过敏", "IMPORT"), memory("m2", "喝咖啡不加糖", "OWNER")] };
  const world: WorldEntryList = { items: [{ id: "w1", keys: ["豆豆"], body: "主人养的猫", enabled: true, source: "IMPORT", createdAt: "2026-12-23T00:00:00Z", updatedAt: "2026-12-23T00:00:00Z" }] };
  const persona: Partial<CompanionPersona> = { companionId: COMPANION, displayName: "SampleCompanion", version: 1, body: "信里的「你」是主人。", dialogueExamples: "", personaTraits: "" };
  api.instead.set(`/v0/companions/${COMPANION}/memories`, memories);
  api.instead.set(`/v0/companions/${COMPANION}/world-entries`, world);
  api.instead.set(`/v0/companions/${COMPANION}/persona`, persona);
  await signIn(page);
  await button(page, "聊天").click();
  await button(page, "聊天设置").click();
  await words(page, "记忆管理").click();
  await expect(words(page, "主人对芒果过敏")).toBeVisible();
  await expect(words(page, "导入时带来的")).toHaveCount(1);
  await expect(page.getByText(/这里的「主人」指的是你/)).toBeVisible();
  for (const [name, text] of [["人设与示例对话", "信里的「你」是主人。"], ["世界书", "主人养的猫"]] as const) {
    await button(page, "返回上一页").click();
    await words(page, name).click();
    await expect(words(page, text)).toBeVisible();
    await expect(page.getByText(/这里的「主人」指的是你/)).toBeVisible();
  }
});

test("网页版的设置里没有构建号", async ({ page }) => {
  await signIn(page);
  await tab(page, "我的").click();
  await button(page, "打开设置").click();
  await expect(words(page, "App 版本")).toBeVisible();
  await expect(page.getByText(/构建号/)).toHaveCount(0);
});
