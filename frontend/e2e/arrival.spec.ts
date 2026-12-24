import type { ImportReview } from "../src/contracts.ts";
import type { CompanionPersona, MemoryList, PlatformFeatures, WorldEntryList } from "../../contracts/chat.ts";
import { CHAT_LOG_CONSENT } from "../../contracts/legal.ts";
import { button, expect, live, signIn, tab, test, words } from "./app.ts";
import type { FakeApi } from "./fake-api.ts";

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
  await tab(page, "小家").click();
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
