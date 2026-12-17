import assert from "node:assert/strict";
import test from "node:test";
import { parseChatPreferences, patchChatPreferences, serializeChatPreferences } from "../src/messages/chat-preference-model.ts";

test("手动未读与置顶和免打扰独立保存，清除提醒只移除提醒字段", () => {
  const previous = parseChatPreferences('{"schemaVersion":1,"items":{"chat":{"pinned":true,"muted":true}}}');
  const marked = patchChatPreferences(previous, "chat", { unreadReminder: true });
  const restored = parseChatPreferences(serializeChatPreferences(marked));
  assert.deepEqual(restored, { chat: { pinned: true, muted: true, unreadReminder: true } });
  assert.deepEqual(patchChatPreferences(restored, "chat", { unreadReminder: false }), previous);
  assert.deepEqual(previous, { chat: { pinned: true, muted: true } });
});

test("手动未读不会创建数字计数，清除最后一项偏好后不留记录", () => {
  const marked = patchChatPreferences({}, "chat", { unreadReminder: true });
  assert.deepEqual(parseChatPreferences(serializeChatPreferences(marked)), {
    chat: { pinned: false, muted: false, unreadReminder: true },
  });
  assert.deepEqual(patchChatPreferences(marked, "chat", { unreadReminder: false }), {});
  assert.deepEqual(parseChatPreferences('{"chat":{"unreadReminder":3}}'), {});
});
