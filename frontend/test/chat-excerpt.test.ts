import assert from "node:assert/strict";
import test from "node:test";
import type { ChatMessage } from "../../contracts/chat.ts";
import { encodeChatReply } from "../src/chat/chat-content.ts";
import { excerptLines, excerptText, selectedMessages } from "../src/chat/excerpt.ts";

const message: ChatMessage = { id: "1", body: "一段正文", companionId: null, status: "SENT",
  failure: null, retryable: false, sentAt: "private", mentions: [] };

test("excerpt includes only displayed text and strips quote identity, time and tools", () => {
  const body = encodeChatReply("新的回答", { speaker: "private", messageId: "1", excerpt: "private" })!;
  const messages = [{ ...message, id: "2", body, companionId: "private" }, message];
  const lines = excerptLines(messages, selectedMessages(messages, ["2", "1"]).map(m => m.id), () => false);
  assert.deepEqual(lines.map(line => line.text), ["一段正文", "新的回答"]);
  assert.equal(JSON.stringify(lines).includes("private"), false);
  for (const patch of [{ status: "RECALLED" as const }, { status: "FAILED" as const }, { audio: { durationMs: 8 } },
    { body: "<tool_call>private</tool_call>" }, { body: "[011120 引用 v1] private" }]) {
    assert.equal(excerptText({ ...message, ...patch }), undefined);
  }
});

test("withdrawn or missing messages cannot supply screenshot text", () => {
  assert.deepEqual(excerptLines([message], ["1"], () => true), []);
  assert.deepEqual(excerptLines([], ["1"], () => false), []);
});
