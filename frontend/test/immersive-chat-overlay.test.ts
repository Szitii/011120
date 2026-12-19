import assert from "node:assert/strict";
import { test } from "node:test";
import { sliceImmersiveMessages } from "../src/home/immersiveChat.ts";
import type { ChatMessage } from "../../contracts/chat.ts";

function msg(id: string, body: string): ChatMessage {
  return {
    id,
    companionId: null,
    body,
    mentions: [],
    status: "SENT",
    failure: null,
    retryable: false,
    sentAt: "2026-12-20T00:00:00.000Z",
  };
}

test("沉浸轻聊天浮层在收起与展开状态正确切片且过滤空消息", () => {
  const items = [
    msg("1", "   "),
    msg("2", "第一句"),
    msg("3", "第二句"),
    msg("4", "第三句"),
    msg("5", "第四句"),
    msg("6", "第五句"),
  ];
  assert.deepEqual(sliceImmersiveMessages(items, false).map(m => m.id), ["3", "4", "5", "6"]);
  assert.deepEqual(sliceImmersiveMessages(items, true).map(m => m.id), ["2", "3", "4", "5", "6"]);
});
