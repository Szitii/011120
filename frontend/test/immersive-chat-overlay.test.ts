import assert from "node:assert/strict";
import { test } from "node:test";
import { formatRoomSpeechBubble, immersiveReplyProblem, sliceImmersiveMessages } from "../src/home/immersiveChat.ts";
import type { ChatMessage } from "../../contracts/chat.ts";

function msg(id: string, body: string | null, extra?: Partial<ChatMessage>): ChatMessage {
  return {
    id,
    companionId: null,
    body,
    mentions: [],
    status: "SENT",
    failure: null,
    retryable: false,
    sentAt: "2026-12-20T00:00:00.000Z",
    ...extra,
  };
}

test("沉浸轻聊天浮层在收起与展开状态正确切片且保留纯图消息", () => {
  // Newest first, as ChatPage has them.
  const items = [
    msg("1", "   "),
    msg("2", "第一句"),
    msg("3", null, { images: [{ path: "p.png", width: 100, height: 100, seen: null }] }),
    msg("4", "第三句"),
    msg("5", "第四句"),
    msg("6", "第五句"),
  ].reverse();
  assert.deepEqual(sliceImmersiveMessages(items, false).map(m => m.id), ["3", "4", "5", "6"]);
  assert.deepEqual(sliceImmersiveMessages(items, true).map(m => m.id), ["2", "3", "4", "5", "6"]);
});

test("最新一条回复没成时说出来，换成别的最新一条就不说", () => {
  const failed = msg("2", null, { companionId: "c", status: "FAILED", failure: "ERROR" });
  assert.match(immersiveReplyProblem([failed, msg("1", "在吗")])!, /没回成/);
  assert.match(immersiveReplyProblem([{ ...failed, status: "BLOCKED" }])!, /安全检查/);
  assert.equal(immersiveReplyProblem([msg("3", "再问一次"), failed]), undefined);
  assert.equal(immersiveReplyProblem([]), undefined);
});

test("头顶短气泡限制在 30 字以内并规范空白", () => {
  assert.equal(formatRoomSpeechBubble("   "), null);
  assert.equal(formatRoomSpeechBubble("今天\n风很轻"), "今天 风很轻");
  const longText = "一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十一二";
  const formatted = formatRoomSpeechBubble(longText);
  assert.ok(formatted);
  assert.equal(Array.from(formatted).length, 30);
  assert.equal(formatted.endsWith("…"), true);
});
