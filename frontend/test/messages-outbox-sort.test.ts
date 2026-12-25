import test from "node:test";
import assert from "node:assert/strict";
import { createChatDraftStore } from "../src/chat/draftStore.ts";
import { effectiveConversationTime, mergeMixedInboxRows, latestCreatedAt } from "../src/messages/mixed-inbox.ts";
import type { Chat, ChatSendResult } from "../../contracts/chat.ts";
import type { DmConversation } from "../../contracts/dms.ts";

function makeChat(id: string, sentAt: string): Chat {
  return {
    id,
    direct: true,
    title: id,
    members: [],
    activeAt: sentAt,
    typing: [],
    recording: [],
    replying: false,
    unreadCount: 0,
    lastMessage: {
      id: `msg-${id}`,
      companionId: null,
      sentAt,
      body: "hi",
      mentions: [],
      status: "SENT",
      failure: null,
      retryable: false,
    },
  };
}

function makeDm(id: string, sentAt: string): DmConversation {
  return {
    id,
    state: "OPEN",
    requestedByMe: true,
    canSend: true,
    createdAt: sentAt,
    updatedAt: sentAt,
    unread: 0,
    other: { id: `u-${id}`, kind: "HUMAN", displayName: id, handle: "", avatar: null, bio: "", closed: false },
    lastMessage: {
      id: `dm-${id}`,
      conversationId: id,
      senderId: `u-${id}`,
      mine: false,
      sentAt,
      body: "dm",
      share: null,
    },
  };
}

test("effectiveConversationTime prefers newer local outbox timestamp and falls back when absent", () => {
  assert.equal(
    effectiveConversationTime("2026-12-16T01:00:00.000Z", "2026-12-16T02:30:00.000Z"),
    "2026-12-16T02:30:00.000Z",
  );
  assert.equal(
    effectiveConversationTime("2026-12-16T03:00:00.000Z", "2026-12-16T02:30:00.000Z"),
    "2026-12-16T03:00:00.000Z",
  );
  assert.equal(
    effectiveConversationTime("2026-12-16T01:00:00.000Z", undefined),
    "2026-12-16T01:00:00.000Z",
  );
  assert.equal(
    effectiveConversationTime(undefined, "2026-12-16T02:30:00.000Z"),
    "2026-12-16T02:30:00.000Z",
  );
});

test("mergeMixedInboxRows promotes conversation with newer failed/pending outbox message and restores order after clear", async () => {
  const store = createChatDraftStore();
  const chatOlder = makeChat("linyu", "2026-12-15T10:00:00.000Z");
  const chatNewer = makeChat("other", "2026-12-16T01:00:00.000Z");
  const dmMid = makeDm("dm-1", "2026-12-15T20:00:00.000Z");

  let shouldFail = true;
  store.outbox.enqueue(
    "linyu",
    {
      key: "k-1",
      body: "offline msg",
      text: "offline msg",
      mentions: [],
      createdAt: "2026-12-16T02:45:00.000Z",
    },
    async () => {
      if (shouldFail) throw new Error("the server is busy");
      return {} as ChatSendResult;
    },
    () => "发送失败",
  );
  await new Promise(resolveDelay => setTimeout(resolveDelay, 0));

  assert.equal(store.outbox.status("linyu"), "发送失败");
  assert.equal(store.outbox.latestAt("linyu"), "2026-12-16T02:45:00.000Z");

  const promoted = mergeMixedInboxRows(
    [chatOlder, chatNewer],
    [dmMid],
    {},
    undefined,
    (kind, id) => (kind === "chat" ? store.outbox.latestAt(id) : undefined),
  );
  assert.deepEqual(
    promoted.map(row => (row.kind === "chat" ? row.chat.id : row.kind === "dm" ? row.dm.id : "support")),
    ["linyu", "other", "dm-1"],
  );

  // Removing/retrying the failed message restores original server timestamp order.
  store.outbox.removeFailed("linyu", "k-1");
  assert.equal(store.outbox.status("linyu"), undefined);
  assert.equal(store.outbox.latestAt("linyu"), undefined);

  const restored = mergeMixedInboxRows(
    [chatOlder, chatNewer],
    [dmMid],
    {},
    undefined,
    (kind, id) => (kind === "chat" ? store.outbox.latestAt(id) : undefined),
  );
  assert.deepEqual(
    restored.map(row => (row.kind === "chat" ? row.chat.id : row.kind === "dm" ? row.dm.id : "support")),
    ["other", "dm-1", "linyu"],
  );
});

test("还没发出去的几条里，按写的时间取最新的；时间坏了的不算", () => {
  const at = (createdAt: string) => ({ createdAt });
  assert.equal(latestCreatedAt([]), undefined);
  assert.equal(latestCreatedAt([at("2026-12-02T00:00:00Z"), at("2026-12-03T08:00:00+08:00"), at("坏的"), at("2026-12-01T00:00:00Z")]), "2026-12-03T08:00:00+08:00");
  assert.equal(latestCreatedAt([at("坏的")]), undefined);
});
