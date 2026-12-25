import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { MAX_WORLD_ENTRIES } from "../../backend/src/companion-import/policy.ts";
import { CARD_SIZE_LIMIT, blockedReason, cutNotes, formatCandidatePreview, importCardName, isCutNote, keptOf, oversizedCard, ownerWordNote,
  prepareImportCard, sendableCard, worldBookCard, worldBookEntries } from "../src/onboarding/import-card.ts";

const cardOf = (...input: Parameters<typeof prepareImportCard>) => prepareImportCard(...input)?.card;

test("structured import picks the documented name priority and withholds private records", () => {
  const input = {
    data: { name: "首选" }, name: "第二", identity: { display_name: "第三", public_interests: ["听歌"] },
    displayName: "第四", character: { name: "第五" }, raw_persona_text: "温和",
    private_memory_vault_v2: { secret: "never uploaded" },
  };
  assert.deepEqual(cardOf(input), { name: "首选", description: "温和\n公开兴趣：听歌", personality: "" });
  assert.deepEqual(cardOf({ identity: input.identity, raw_persona_text: "温和" }),
    { name: "第三", description: "温和\n公开兴趣：听歌", personality: "" });
  assert.equal(cardOf({ character: { name: "第五" } })?.name, "第五");
});

test("preserves standard V2 layout for firewall review and accepts a manually supplied missing name", () => {
  const card = cardOf({
    spec: "chara_card_v2", spec_version: "2.0",
    data: { name: " ", description: "简介", personality: "性格", system_prompt: "待防火墙检查" },
  }, "  家机  ")!;
  assert.equal(importCardName(card), "家机");
  assert.deepEqual(card.data, { name: "家机", description: "简介", personality: "性格", system_prompt: "待防火墙检查" });
  assert.equal(cardOf(["不是角色卡"]), undefined);
});

test("custom exports pass the supported memory list to the firewall while retaining the private vault locally", () => {
  const card = cardOf({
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
    { card: { data: { name: "小雨", scenario: "海边", character_book: { entries: [{ keys: ["海"], content: "去年夏天" }] } } }, notes: [], lengths: {} });
});

/** What the server counts (inspectShape in backend/src/companion-import/parser.ts). */
function serverTakes(value: unknown): boolean {
  let nodes = 0, characters = 0, longest = 0;
  const count = (item: unknown) => {
    nodes++;
    if (typeof item === "string") {
      assert.ok(item.isWellFormed());
      characters += item.length;
      longest = Math.max(longest, item.length);
    } else if (item !== null && typeof item === "object") Object.values(item).forEach(count);
  };
  count(value);
  return nodes <= 10_000 && characters <= 128_000 && longest <= 32_000 && new TextEncoder().encode(JSON.stringify(value)).length <= 256 * 1024;
}

test("世界书大的卡也送得出去：留下服务器会用的那些，并说清楚带了多少", () => {
  const card = (count: number, content: string, more = {}) => ({ spec: "chara_card_v2", spec_version: "2.0", name: "重复一份", data: { name: "小雨", ...more,
    character_book: { entries: Array.from({ length: count }, (_, n) => ({ keys: [`词${n}`], content, enabled: n % 3 !== 0, extensions: { position: n } })) } } });
  const entries = (sent: ReturnType<typeof sendableCard>) => ((sent!.card.data as { character_book: { entries: { keys: string[]; content: string }[] } }).character_book.entries);
  // 300 条 600 字：超过 256 KB。200 条 800 个英文字符：不到 200 KB，但总字数超过服务器的上限。
  for (const [count, content, recent, taken] of [[300, "雨".repeat(600), true, MAX_WORLD_ENTRIES], [300, "雨".repeat(600), false, 50],
    [200, "rain and sea, ".repeat(58).slice(0, 800), true, MAX_WORLD_ENTRIES]] as const) {
    const sent = sendableCard(card(count, content), recent);
    assert.ok(serverTakes(sent!.card));
    assert.equal(entries(sent).length, taken);
    // 关着的条目不占名额。
    assert.deepEqual(entries(sent)[0], { keys: ["词1"], content, enabled: true });
    assert.deepEqual(sent!.notes, [`世界书里能用的共 ${count - Math.ceil(count / 3)} 条，带入前 ${taken} 条。`]);
    assert.equal(sent!.card.name, undefined);
  }
  const long = sendableCard(card(120, "🌧".repeat(1500), { description: "晴".repeat(40_000), mes_example: "短" }))!;
  assert.ok(serverTakes(long.card));
  assert.equal(Array.from(entries(long)[0].content).length, 1000);
  assert.deepEqual(long.lengths, { description: 40_000 });
  assert.match(long.notes.join(), /带入前 \d+ 条.*条世界书内容较长/);
  assert.deepEqual(cutNotes([{ sourcePath: "$.data.description", keptCharacters: 2900, totalCharacters: 4000 }], long.lengths), ["描述共 40000 字，带入前 2900 字。"]);
  // 一万多个节点，字数很少。
  assert.ok(serverTakes(sendableCard(card(4000, "短"))!.card));
  assert.deepEqual(sendableCard(card(3, "短"))!.notes, []);
  assert.equal(entries(sendableCard(card(3, "短"))).length, 3);
  // 条目全关着，但很长：别的照样送。
  const off = { name: "小雨", description: "晴", character_book: { entries: Array.from({ length: 60 }, () => ({ keys: ["海"], content: "雨".repeat(3_000), enabled: false })) } };
  assert.deepEqual(sendableCard({ data: off })!.card, { data: { ...off, character_book: { entries: [] } } });
});

test("常驻的世界书条目没有触发词也带，只带人设放得下的那些", () => {
  const always = Array.from({ length: 400 }, (_, n) => ({ keys: [], content: `第 ${n} 条规矩`.padEnd(600, "。"), constant: true }));
  const sent = sendableCard({ data: { name: "小雨", character_book: { entries: [...always, { keys: ["海"], content: "去年夏天" }] } } })!;
  const { entries } = (sent.card.data as { character_book: { entries: object[] } }).character_book;
  assert.equal(entries.length, 6);
  assert.deepEqual(entries.at(-1), { keys: ["海"], content: "去年夏天" });
});

test("用户填的名字盖过卡里读到的，V3 的昵称一起换", () => {
  const data = { name: "Narrator v2 (final)", nickname: "旧昵称", description: "{{char}} 爱笑" };
  assert.deepEqual(prepareImportCard({ spec: "chara_card_v3", data }, " 小雨 ")!.card.data, { name: "小雨", nickname: "小雨", description: "{{char}} 爱笑", personality: "" });
  assert.deepEqual(prepareImportCard({ spec: "chara_card_v3", data }, " ")!.card.data, { ...data, personality: "" });
  const legacy = prepareImportCard({ name: "旧", description: "晴" }, "小雨")!.card;
  assert.deepEqual([legacy.name, legacy.nickname], ["小雨", undefined]);
  assert.equal(prepareImportCard({ identity: { display_name: "旧" } }, "小雨")!.card.name, "小雨");
});

test("单独的世界书文件认得出来，更新已有家机时转成能带的条目；角色卡不会被当成世界书", () => {
  const file = { entries: { 0: { key: ["海", "沙滩"], keysecondary: [], content: "去年夏天", disable: false, constant: false }, 1: { key: ["雪"], content: "没去成", disable: true },
    2: { key: [], content: "一直都在", constant: true } } };
  const entries = worldBookEntries(file)!;
  assert.deepEqual(entries, [{ keys: ["海", "沙滩"], content: "去年夏天", enabled: true }, { keys: ["雪"], content: "没去成", enabled: false }, { keys: [], content: "一直都在", enabled: true }]);
  const book = worldBookCard(entries, "小雨")!;
  assert.deepEqual(book.card, { spec: "chara_card_v2", spec_version: "2.0", data: { name: "小雨", character_book: { entries: entries.slice(0, 2) } } });
  assert.deepEqual(book.notes, ["有 1 条没有触发词，没有带入。"]);
  assert.ok(book.book && worldBookCard([], "小雨")!.book && !sendableCard(book.card)!.book);
  assert.equal(worldBookEntries({ spec: "lorebook_v3", data: { name: "海边", entries: [{ keys: ["海"], content: "去年夏天", enabled: true }] } })?.length, 1);
  assert.equal(worldBookEntries({ name: "海边的书", description: "", entries: [] })?.length, 0);
  for (const card of [{ name: "小雨", description: "晴" }, { spec: "chara_card_v2", data: { name: "小雨", character_book: file } }, { name: "小雨", personality: "静", entries: [] }, [], null, "x"]) {
    assert.equal(worldBookEntries(card), undefined);
  }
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
  // 0.11.0 起一条说明管一批。
  const lists = [
    { sourcePath: "$.data.character_book", safePreview: "World book: 50 of 120 entries" },
    { sourcePath: "$.data.character_book", safePreview: "World book: 2 of 3 always-on entries" },
    { sourcePath: "$.data.character_book", safePreview: "World book: 4 entries not used (switched off, or without keys or content)" },
    { sourcePath: "$.data.memories", safePreview: "Memories: 50 of 52" },
  ];
  assert.deepEqual(cutNotes(lists), ["世界书共 120 条，带入前 50 条。", "常驻设定共 3 条，放得下 2 条。",
    "世界书有 4 条没有带入：在卡里关着，或者没有触发词、没有内容。", "记忆共 52 条，带入前 50 条。"]);
  assert.ok(lists.every(isCutNote));
  assert.equal(isCutNote({ sourcePath: "$.data.description", safePreview: "Links are masked" }), false);
  assert.deepEqual(cutNotes([]), []);
  assert.deepEqual([{ keptCharacters: 0 }, { safePreview: "Cut to 600 characters" }, { safePreview: "[REDACTED]" }, {}]
    .map(item => keptOf({ sourcePath: "$.data.description", ...item })), [0, 600, NaN, NaN]);
});

test("卡上的图片写完了才交给头像页：没写完就读，读到的是空文件", () => {
  assert.match(readFileSync(new URL("../src/onboarding/card-picture.ts", import.meta.url), "utf8"), /await file\.write\(png\);\s*return file\.uri;/);
});

test("带不进来的一项说得出原因", () => {
  const findings = [
    { id: "f1", type: "POSSIBLE_PROMPT_INJECTION", sourcePath: "$.data.description" }, { id: "f2", type: "CREDENTIAL", sourcePath: "$.data.description" },
    { id: "f3", type: "FIELD_CONSTRAINT", sourcePath: "$.data.name", safePreview: "Display name exceeds 200 characters" },
    { id: "f4", type: "FIELD_CONSTRAINT", sourcePath: "$.data.character_book.entries[0].keys", safePreview: "A trigger word written as a pattern cannot be used" },
    { id: "f5", type: "SOMETHING_NEW", sourcePath: "$.data.name" },
  ];
  assert.equal(blockedReason({ blockedByFindingIds: ["f1", "f2", "f1"] }, findings), "这项带不进来：有像系统指令的句子，像是有密码或密钥。");
  assert.equal(blockedReason({ blockedByFindingIds: ["f3"] }, findings), "这项带不进来：名字超过 200 个字。");
  assert.match(blockedReason({ blockedByFindingIds: ["f4"] }, findings), /触发词是一段匹配规则/);
  for (const blockedByFindingIds of [["f5"], [], undefined]) assert.equal(blockedReason({ blockedByFindingIds }, findings), "该项未通过检查，无法带入。");
});
