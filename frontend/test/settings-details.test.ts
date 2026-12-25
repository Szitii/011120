import assert from "node:assert/strict";
import test from "node:test";
import type { CompanionSkills, VoiceInfo } from "../../contracts/chat.ts";
import { countSummary, frequencyLabel, groupVoices, memoryInput, memorySummary, personaSummary, skillLimitMessage, skillSummary, worldEntryInput } from "../src/chat/settings-details.ts";
import { deleteChatMessage, deleteCompanionMessage, unusedSettingsNote } from "../src/chat/settings-notes.ts";

test("settings summaries distinguish an empty list from an unread list", () => {
  assert.equal(countSummary(), undefined);
  assert.equal(countSummary(0, "无"), "无");
  assert.equal(countSummary(3), "3 条");
  assert.equal(frequencyLabel("OFF"), "关");
  assert.equal(memorySummary("SOMETIMES"), "偶尔");
  assert.equal(memorySummary("OFTEN", 0), "经常 · 0 条");
  assert.equal(personaSummary(), undefined);
  assert.equal(personaSummary({
    identitySummary: "小猫", personaTraits: " ", speakingStyle: "", values: "", boundaries: "", aspirations: "", dialogueExamples: "你好",
  }), "已填 2 项");
});

test("skill summary includes official, own and enabled marketplace skills", () => {
  const catalog = {
    maxEnabled: 5,
    official: [{ id: "active", enabled: true }, { id: "inactive", enabled: false }],
    own: [{ id: "own", enabled: false }],
    shared: [{ id: "shared" }],
  } as CompanionSkills;
  assert.deepEqual(skillSummary(catalog), { enabled: 2, max: 5 });
  assert.equal(skillSummary(undefined), undefined);
});

test("voice groups put female voices first and preserve ordering within each group", () => {
  const makeVoice = (id: string, gender: VoiceInfo["gender"]): VoiceInfo => ({ id, name: id, gender, description: "" });
  const man = makeVoice("m", "MALE");
  const first = makeVoice("f1", "FEMALE");
  const second = makeVoice("f2", "FEMALE");
  assert.deepEqual(groupVoices([man, first, second]), [
    { label: "女声", voices: [first, second] }, { label: "男声", voices: [man] },
  ]);
  assert.deepEqual(groupVoices([man]), [{ label: "男声", voices: [man] }]);
  assert.deepEqual(groupVoices([]), []);
});

test("world forms trim and deduplicate keys and enforce contract limits in Unicode code points", () => {
  const emoji = "🐱";
  assert.deepEqual(worldEntryInput(" 宠物\r\n小猫\n宠物\n ", ` ${emoji.repeat(1000)} `, false), {
    keys: ["宠物", "小猫"], body: emoji.repeat(1000), enabled: false,
  });
  assert.deepEqual(worldEntryInput("豆豆，橘猫、小橘,cat；猫;Dou Dou", "正文", true)?.keys, ["豆豆", "橘猫", "小橘", "cat", "猫", "Dou Dou"]);
  // Words an import brought with a comma in them stay whole while nobody changes them.
  const kept = ["晚安，好梦", "Tokyo, Japan", ";)"];
  assert.deepEqual(worldEntryInput(kept.join("\n"), "正文", true, kept)?.keys, kept);
  assert.deepEqual(worldEntryInput("晚安，好梦\n猫，狗", "正文", true, kept)?.keys, ["晚安，好梦", "猫", "狗"]);
  assert.ok(worldEntryInput(emoji.repeat(40), "正文", true));
  assert.equal(worldEntryInput(emoji.repeat(41), "正文", true), undefined);
  assert.equal(worldEntryInput("触发", emoji.repeat(1001), true), undefined);
  assert.equal(worldEntryInput("触发", " ", true), undefined);
  assert.equal(worldEntryInput(" ", "正文", true), undefined);
  assert.equal(worldEntryInput("小\t猫", "正文", true), undefined);
  assert.equal(worldEntryInput(Array.from({ length: 9 }, (_, i) => `关键词${i}`).join("\n"), "正文", true), undefined);
});

test("memory forms enforce the body and collection limits without truncating input", () => {
  const body = "🐱".repeat(500);
  assert.equal(memoryInput(` ${body} `, 199), body);
  assert.equal(memoryInput(" ", 0), undefined);
  assert.equal(memoryInput(`${body}猫`, 0), undefined);
  assert.equal(memoryInput("记忆", 200), undefined);
});

test("技能开满时说清楚上限和怎么办，不叫人刷新", () => {
  const skills = (own: number) => ({ maxEnabled: 5, official: [], shared: [], own: Array.from({ length: own }, () => ({ enabled: false })) }) as unknown as CompanionSkills;
  assert.equal(skillLimitMessage(skills(1)), "最多同时打开 5 个技能，先关掉一个。");
  assert.equal(skillLimitMessage(skills(1), true), "最多同时打开 5 个技能，先关掉一个，或者先不启用，存好再说。");
  assert.equal(skillLimitMessage(skills(10), true), "自己写的技能最多 10 个，先删掉一个。");
  assert.equal(skillLimitMessage(skills(10)), "最多同时打开 5 个技能，先关掉一个。");
  assert.match(skillLimitMessage(undefined), /已达上限，先关掉一个/);
});

test("别的程序在回复时，用不到的设置页写明用不到；平台、自带 Key 和没接管的不写", () => {
  const pages = ["persona", "memory", "world", "skills", "rules", "voice", "title", "reminders"];
  const noted = (mode: Parameters<typeof unusedSettingsNote>[1]) => pages.filter(page => unusedSettingsNote(page, mode));
  assert.deepEqual(noted({ base: "EXTERNAL" }), ["memory", "world", "skills"]);
  assert.deepEqual(noted({ base: "PLATFORM", local: "offline" }), pages);
  for (const mode of [undefined, {}, { base: "PLATFORM" }, { base: "BYOK" }, { base: "BYOK", local: "missing-permissions" }] as const) assert.deepEqual(noted(mode), []);
  // 本地 Agent 只接私聊，群聊还是原来的连接回。
  assert.match(unusedSettingsNote("memory", { base: "BYOK", local: "online" })!, /私聊.*用不到.*群聊里照旧会用/);
  assert.match(unusedSettingsNote("memory", { base: "EXTERNAL", local: "online" })!, /群聊由你自己的服务回复，它也收不到/);
  assert.match(unusedSettingsNote("title", { base: "EXTERNAL", local: "online" })!, /群聊里照旧会用/);
  // 平台不把人设交给本地 Agent。只接了自己的服务时，人设页自己有说明。
  assert.match(unusedSettingsNote("persona", { base: "PLATFORM", local: "online" })!, /用不到这里的人设。群聊里照旧会用/);
  assert.match(unusedSettingsNote("persona", { base: "EXTERNAL", local: "online" })!, /用不到这里的人设。群聊由你自己的服务回复/);
  assert.equal(unusedSettingsNote("proactive", { base: "EXTERNAL", local: "online" }), undefined);
});

test("删会话说到提醒和小结，删家机说到只在手机上的照片", () => {
  assert.match(deleteChatMessage(true), /无法恢复.*提醒.*小结/);
  assert.equal(deleteChatMessage(false), "删除后无法恢复这段聊天记录。");
  assert.match(deleteCompanionMessage(12), /12 张照片只存在这台手机上.*系统相册.*隐私政策/);
  assert.doesNotMatch(deleteCompanionMessage(0), /照片/);
});
