import assert from "node:assert/strict";
import test from "node:test";
import type { CompanionPersona } from "../../contracts/chat.ts";
import { personaConflict, personaCount, personaLimit, personaPatch, readPersonaText } from "../src/chat/persona-content.ts";

test("persona uses the server body verbatim including empty migrated values and over-limit text", () => {
  const body = "旧".repeat(3600);
  assert.deepEqual(readPersonaText({ body, identitySummary: "旧简介", dialogueExamples: "你好" }),
    { body, dialogueExamples: "你好" });
  assert.equal(readPersonaText({ body: "", identitySummary: "旧简介" }).body, "");
  assert.equal(readPersonaText({ identitySummary: " 旧简介 ", speakingStyle: "轻声\n慢说" }).body,
    "【简介】\n旧简介\n\n【说话风格】\n轻声\n慢说");
});

test("persona patches one field and a version, using Unicode counts and explicit clearing", () => {
  const body = "🌙".repeat(personaLimit("body"));
  assert.equal(personaCount(` ${body}\n`), 3000);
  assert.deepEqual(personaPatch("body", ` ${body}\n`, 7), { version: 7, body });
  assert.equal(personaPatch("body", body + "字", 7), undefined);
  assert.equal(personaPatch("dialogueExamples", "字".repeat(1501), 7), undefined);
  assert.deepEqual(personaPatch("dialogueExamples", " \n", 8), { version: 8, dialogueExamples: "" });
});


test("only a new version allows retrying the retained draft against a different baseline", () => {
  const latest: CompanionPersona = {
    companionId: "fixture", displayName: "测试家机", version: 8, updatedAt: "2026-12-11T00:00:00Z",
    body: "另一端写的正文", dialogueExamples: "示例", identitySummary: "", personaTraits: "",
    speakingStyle: "", values: "", boundaries: "", aspirations: "",
  };
  assert.deepEqual(personaConflict(latest, "body", " 另一端写的正文 ", 7), { kind: "saved" });
  assert.deepEqual(personaConflict(latest, "body", "本次正文", 7), { kind: "new-version", version: 8 });
  assert.deepEqual(personaConflict(latest, "body", "本次正文", 8), { kind: "rate-limited" });
});
