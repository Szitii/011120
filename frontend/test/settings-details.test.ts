import assert from "node:assert/strict";
import test from "node:test";
import type { CompanionSkills, VoiceInfo } from "../../contracts/chat.ts";
import { countSummary, frequencyLabel, groupVoices, memoryInput, memorySummary, personaSummary, skillSummary, worldEntryInput } from "../src/chat/settings-details.ts";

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
  assert.deepEqual(skillSummary(catalog), { enabled: 2, total: 4 });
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
