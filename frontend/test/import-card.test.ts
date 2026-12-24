import assert from "node:assert/strict";
import test from "node:test";
import { CARD_SIZE_LIMIT, cutNotes, formatCandidatePreview, importCardName, keptOf, normalizeImportCard, oversizedCard, ownerWordNote, prepareImportCard, sendableCard } from "../src/onboarding/import-card.ts";

test("structured import picks the documented name priority and withholds private records", () => {
  const input = {
    data: { name: "首选" }, name: "第二", identity: { display_name: "第三", public_interests: ["听歌"] },
    displayName: "第四", character: { name: "第五" }, raw_persona_text: "温和",
    private_memory_vault_v2: { secret: "never uploaded" },
  };
  assert.deepEqual(normalizeImportCard(input), { name: "首选", description: "温和\n公开兴趣：听歌", personality: "" });
  assert.deepEqual(normalizeImportCard({ identity: input.identity, raw_persona_text: "温和" }),
    { name: "第三", description: "温和\n公开兴趣：听歌", personality: "" });
  assert.equal(normalizeImportCard({ character: { name: "第五" } })?.name, "第五");
});

test("preserves standard V2 layout for firewall review and accepts a manually supplied missing name", () => {
  const card = normalizeImportCard({
    spec: "chara_card_v2", spec_version: "2.0",
    data: { name: " ", description: "简介", personality: "性格", system_prompt: "待防火墙检查" },
  }, "  家机  ")!;
  assert.equal(importCardName(card), "家机");
  assert.deepEqual(card.data, { name: "家机", description: "简介", personality: "性格", system_prompt: "待防火墙检查" });
  assert.equal(normalizeImportCard(["不是角色卡"]), undefined);
});

test("custom exports pass the supported memory list to the firewall while retaining the private vault locally", () => {
  const card = normalizeImportCard({
    identity: { display_name: "阿宁" }, memories: ["一起去看海", { private: true }],
    private_memory_vault: ["不随请求发送"],
  });
  assert.deepEqual(card, { name: "阿宁", description: "", personality: "", memories: ["一起去看海"] });
});

test("previews world-book triggers and text without stringifying candidate objects", () => {
  assert.equal(formatCandidatePreview("worldEntry", { keys: ["小白", "猫"], body: "一只猫" }), "触发词：小白、猫\n一只猫");
  assert.equal(formatCandidatePreview("dialogueExamples", "你好\n早上好"), "你好\n早上好");
  assert.equal(formatCandidatePreview("worldEntry", { keys: ["未知字段"] }), "这项资料暂时无法预览。");
});

test("原文里称用户为主人时说明是谁，没有这个词就不提", () => {
  assert.match(ownerWordNote(["一起看过海", "主人对芒果过敏"])!, /「主人」指的是你/);
  assert.equal(ownerWordNote(["一起看过海"]), undefined);
  // Somebody in the card's own story, not the user.
  assert.equal(ownerWordNote(["她是这本小说的主人公", "酒馆的女主人"]), undefined);
  assert.ok(ownerWordNote(["酒馆的女主人", "她叫你主人"]));
  assert.equal(ownerWordNote([]), undefined);
});

test("V2 扩展和数组中的私密记忆库在本地剔除，其余审核字段保留", () => {
  const nested = { privateMemoryVault: ["排除"], visible: "保留" };
  const data = { name: "小雨", extensions: { PRIVATE_MEMORY_VAULT_V2: {}, entries: [nested] } };
  const result = prepareImportCard({ spec: "chara_card_v2", data });
  assert.equal(result?.partial, undefined);
  assert.deepEqual((result?.card.data as typeof data).extensions, { entries: [{ visible: "保留" }] });
  assert.deepEqual(nested.privateMemoryVault, ["排除"]);
});

test("V3 卡与 V2 卡一样整份送审，世界书和示例对话都在，缺名字可先补填", () => {
  const data = { description: "安静", mes_example: "<START>\n{{char}}：嗯。", character_book: { entries: [{ keys: ["海"], content: "去年夏天" }] } };
  const prepared = prepareImportCard({ spec: "chara_card_v3", spec_version: "3.0", data }, "小雨");
  assert.equal(prepared?.partial, undefined);
  assert.equal(prepared?.card.spec, "chara_card_v2");
  assert.deepEqual(prepared?.card.data, { ...data, name: "小雨", personality: "" });
});

test("结构化资料的确认范围匹配实际送审字段", () => {
  const data = { memories: ["雨天散步", " ", { text: "其他" }], character_book: { entries: [] } };
  const prepared = prepareImportCard({ data }, "小雨");
  assert.deepEqual(prepared?.card, { name: "小雨", description: "", personality: "", memories: ["雨天散步"] });
  assert.match(prepared!.partial!, /1 条文字记忆/);
  assert.match(prepareImportCard({ identity: { display_name: "雨", public_interests: ["书"] } })!.partial!, /公开兴趣/);
  assert.equal(prepareImportCard({ name: "小雨", description: "晴" })?.partial, undefined);
});

test("粘贴角色卡与文件按相同 UTF-8 字节上限判断", () => {
  const limit = "a".repeat(CARD_SIZE_LIMIT - 7) + "家🌙";
  assert.equal(oversizedCard(limit), false);
  assert.equal(oversizedCard(limit + "a"), true);
  assert.equal(oversizedCard("家".repeat(90000)), true);
});

test("服务器用不上的脚本和开场白不送，它们再长也不会让整张卡被拒", () => {
  const long = "x".repeat(CARD_SIZE_LIMIT);
  const book = { entries: [{ keys: ["海"], content: "去年夏天", extensions: { script: long } }] };
  assert.deepEqual(sendableCard({ first_mes: long, data: { name: "小雨", scenario: "海边", assets: [{ uri: long }], extensions: { regex_scripts: [long] },
    first_mes: long, alternate_greetings: [long], group_only_greetings: [], system_prompt: long, post_history_instructions: "", creator_notes: "", character_book: book } }),
    { data: { name: "小雨", scenario: "海边", character_book: { entries: [{ keys: ["海"], content: "去年夏天" }] } } });
  assert.equal(sendableCard({ data: { name: "小雨", description: "字".repeat(CARD_SIZE_LIMIT) } }), undefined);
});

test("审核页说明每一项截掉了多少，旧服务器只说保留多少", () => {
  assert.deepEqual(cutNotes([
    { sourcePath: "$.data.description", keptCharacters: 1400, totalCharacters: 4200, safePreview: "Cut to 1400 characters" },
    { sourcePath: "$.data.character_book.entries[0].content", keptCharacters: 1000, totalCharacters: 1500 },
    { sourcePath: "$.data.character_book.entries[3].content", safePreview: "Cut to 1000 characters" },
    { sourcePath: "$.mes_example", safePreview: "Cut to 1500 characters" },
    { sourcePath: "$.data.name", safePreview: "小雨" },
    { sourcePath: "$.data.system_prompt" },
  ]), ["描述共 4200 字，带入前 1400 字。", "示例对话较长，只带入前 1500 字。", "2 条世界书内容较长，只带入每条的开头。"]);
  assert.deepEqual(cutNotes([]), []);
  assert.deepEqual([{ keptCharacters: 0 }, { safePreview: "Cut to 600 characters" }, { safePreview: "[REDACTED]" }, {}]
    .map(item => keptOf({ sourcePath: "$.data.description", ...item })), [0, 600, NaN, NaN]);
});
