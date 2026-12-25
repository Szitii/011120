import assert from "node:assert/strict";
import { test } from "node:test";
import type { Chat, ChatMessage } from "../../contracts/chat.ts";
import { encodeCommunityShare } from "../src/community/share-message.ts";
import { chatUnreadTotal, conversationSummary, hasReadReply, incomingConversation } from "../src/messages/conversation-summary.ts";

function message(id: string, sentAt: string, overrides: Partial<ChatMessage> = {}): ChatMessage {
  return { id, sentAt, companionId: "companion", body: "你好", status: "SENT", mentions: [], failure: null, retryable: false, ...overrides };
}

function chat(id: string, lastMessage: ChatMessage, unreadCount = 1): Chat {
  return { id, title: null, direct: true, members: [{ companionId: "companion", displayName: "小圆", avatar: null }],
    lastMessage, unreadCount, typing: [], replying: false, activeAt: lastMessage.sentAt };
}

const old = message("old", "2026-12-09T02:00:00.100001Z");
const newMessage = message("new", "2026-12-09T02:00:00.100002Z");
const later = message("later", "2026-12-09T02:00:00.100003Z");

test("conversation summaries keep shared posts and comments readable without their machine metadata", () => {
  const post = { kind: "post", postId: "post-1", author: "小圆", excerpt: "今日碎片" } as const;
  const comment = { ...post, kind: "comment", commentId: "comment-1" } as const;
  assert.equal(conversationSummary({ ...old, body: encodeCommunityShare(post) }), "转发了 小圆 的动态 · 今日碎片");
  assert.equal(conversationSummary({ ...old, body: encodeCommunityShare(comment, "看看这个") }), "转发了 小圆 的评论 · 看看这个");
  assert.equal(conversationSummary({ ...old, body: "第一行\n 第二行" }), "第一行 第二行");
  assert.equal(conversationSummary({ ...old, audio: { durationMs: 400 } }), "语音消息");
});

test("unread aggregates message counts and falls back to server badges for legacy data", () => {
  assert.equal(chatUnreadTotal([]), 0);
  assert.equal(chatUnreadTotal([chat("one", old, 2), chat("two", later, 3)]), 5);
  assert.equal(chatUnreadTotal([chat("one", old, 2), chat("two", later, 3)], id => id === "two"), 2);
  assert.equal(chatUnreadTotal([{ ...chat("legacy", old), unreadCount: undefined }]), undefined);
});

test("a reply counts as read only when it is the last word and nothing is unread", () => {
  assert.equal(hasReadReply(undefined), false);
  assert.equal(hasReadReply([chat("one", old, 1)]), false);
  assert.equal(hasReadReply([chat("one", message("mine", old.sentAt, { companionId: null }), 0)]), false);
  assert.equal(hasReadReply([chat("one", message("failed", old.sentAt, { status: "FAILED", body: null }), 0)]), false);
  assert.equal(hasReadReply([chat("one", old, 1), chat("two", later, 0)]), true);
});

test("incoming banner shows the newest unread outside the current chat and skips muted chats", () => {
  const older = chat("one", newMessage);
  const newest = chat("two", later);
  const before = [chat("one", old), chat("two", old)];
  assert.equal(incomingConversation(before, [older, newest], undefined, () => false), newest);
  assert.equal(incomingConversation(before, [older, newest], { chatId: "two" }, () => false), older);
  assert.equal(incomingConversation(before, [older, newest], undefined, id => id === "two"), older);
  assert.equal(incomingConversation(before, [older, newest], { companionId: "companion" }, () => false), undefined);
});

test("incoming banner skips duplicates, stale heads, sent-by-me messages and messages already read", () => {
  assert.equal(incomingConversation([chat("one", later)], [chat("one", old)], undefined, () => false), undefined);
  assert.equal(incomingConversation([chat("one", later)], [chat("one", { ...later, body: "已更新" })], undefined, () => false), undefined);
  assert.equal(incomingConversation([chat("one", old)], [
    chat("one", { ...newMessage, companionId: null }),
    chat("two", later, 0),
  ], undefined, () => false), undefined);
});
