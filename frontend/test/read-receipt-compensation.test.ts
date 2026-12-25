import test from "node:test";
import assert from "node:assert/strict";
import {
  applyPendingReadToChats,
  applyPendingReadToDms,
  createReadReceiptStore,
  pendingReadsOf,
  type ReadReceiptStorage,
} from "../src/chat/readReceiptCompensation.ts";
import type { Chat } from "../../contracts/chat.ts";
import type { DmConversation } from "../../contracts/dms.ts";

function memoryStorage(): ReadReceiptStorage {
  const map = new Map<string, string>();
  return {
    async getItem(key) {
      return map.get(key) ?? null;
    },
    async setItem(key, value) {
      map.set(key, value);
    },
    async removeItem(key) {
      map.delete(key);
    },
  };
}

function makeChat(id: string, unreadCount: number, msgId: string, sentAt: string): Chat {
  return {
    id,
    direct: true,
    title: id,
    members: [],
    activeAt: sentAt,
    typing: [],
    recording: [],
    replying: false,
    unreadCount,
    lastMessage: {
      id: msgId,
      companionId: "comp-1",
      sentAt,
      body: "hello",
      mentions: [],
      status: "SENT",
      failure: null,
      retryable: false,
    },
  };
}

function makeDm(id: string, unread: number, msgId: string, sentAt: string): DmConversation {
  return {
    id,
    state: "OPEN",
    requestedByMe: true,
    canSend: true,
    unread,
    createdAt: sentAt,
    updatedAt: sentAt,
    other: { id: "u-1", kind: "HUMAN", displayName: "好友", handle: "", avatar: null, bio: "", closed: false },
    lastMessage: {
      id: msgId,
      conversationId: id,
      senderId: "u-1",
      mine: false,
      body: "hi",
      share: null,
      sentAt,
    },
  };
}

test("readReceiptCompensation never downgrades newer read position and preserves newer offline reads", async () => {
  const storage = memoryStorage();
  const store = createReadReceiptStore(storage, "owner-1");

  await store.record({ kind: "chat", conversationId: "c1", messageId: "m2", sentAt: "2026-12-18T01:02:00.000Z" });
  await store.record({ kind: "chat", conversationId: "c1", messageId: "m1", sentAt: "2026-12-18T01:01:00.000Z" });

  let list = await store.list();
  assert.equal(list.length, 1);
  assert.equal(list[0]?.messageId, "m2");

  // Confirming an older message must not clear the newer offline read receipt.
  await store.clearIfCovered("chat", "c1", "2026-12-18T01:01:00.000Z", "m1");
  list = await store.list();
  assert.equal(list.length, 1);
  assert.equal(list[0]?.messageId, "m2");

  // Confirming the covered message clears it.
  await store.clearIfCovered("chat", "c1", "2026-12-18T01:02:00.000Z", "m2");
  assert.equal((await store.list()).length, 0);
});

test("readReceiptCompensation persists across restart, flushes online, drops 404, and stops on abort or transient failure", async () => {
  const storage = memoryStorage();
  const store1 = createReadReceiptStore(storage, "owner-1");
  await store1.record({ kind: "chat", conversationId: "c1", messageId: "m10", sentAt: "2026-12-18T01:10:00.000Z" });
  await store1.record({ kind: "dm", conversationId: "d1", messageId: "dm5", sentAt: "2026-12-18T01:11:00.000Z" });
  await store1.record({ kind: "support", conversationId: "support" });

  // Simulated restart + transient offline failure stops without losing entries.
  const store2 = createReadReceiptStore(storage, "owner-1");
  const firstFlush = await store2.flush({
    chatClient: {
      markRead: async () => {
        throw new TypeError("Network request failed");
      },
    },
    dmClient: {
      markRead: async () => makeDm("d1", 0, "dm5", "2026-12-18T01:11:00.000Z"),
    },
  });
  assert.equal(firstFlush.size, 0);
  assert.equal((await store2.list()).length, 3);

  // Back online: c1 throws 404 (dropped), d1 and support succeed (cleared).
  const calls: string[] = [];
  const secondFlush = await store2.flush({
    chatClient: {
      markRead: async id => {
        calls.push(`chat:${id}`);
        throw Object.assign(new Error("Not found"), { status: 404 });
      },
    },
    dmClient: {
      markRead: async (id, msgId) => {
        calls.push(`dm:${id}:${msgId}`);
        return makeDm(id, 0, msgId, "2026-12-18T01:11:00.000Z");
      },
    },
  });
  assert.deepEqual(calls, ["chat:c1", "dm:d1:dm5"]);
  assert.equal(secondFlush.has("dm"), true);
  assert.equal(secondFlush.has("support"), false);
  assert.equal((await store2.list()).length, 0);

  // Account isolation: owner-2 has its own separate queue.
  const other = createReadReceiptStore(storage, "owner-2");
  await other.record({ kind: "chat", conversationId: "c2", messageId: "m1", sentAt: "2026-12-18T01:00:00.000Z" });
  const ac = new AbortController();
  ac.abort();
  await other.flush({
    signal: ac.signal,
    chatClient: {
      markRead: async () => {
        throw new Error("must not run after abort");
      },
    },
  });
  assert.equal((await other.list()).length, 1);
});

test("pending read projections clear covered unread counts and keep newly arrived messages unread", () => {
  const chatMap = new Map([
    ["c1", { kind: "chat" as const, conversationId: "c1", messageId: "m2", sentAt: "2026-12-18T01:02:00.000Z", updatedAt: "2026-12-18T01:02:01.000Z" }],
  ]);
  const coveredChat = makeChat("c1", 3, "m2", "2026-12-18T01:02:00.000Z");
  const newerChat = makeChat("c1", 1, "m3", "2026-12-18T01:03:00.000Z");
  assert.equal(applyPendingReadToChats([coveredChat], chatMap)[0]?.unreadCount, 0);
  assert.equal(applyPendingReadToChats([newerChat], chatMap)[0]?.unreadCount, 1);

  const dmMap = new Map([
    ["d1", { kind: "dm" as const, conversationId: "d1", messageId: "dm2", sentAt: "2026-12-18T01:02:00.000Z", updatedAt: "2026-12-18T01:02:01.000Z" }],
  ]);
  assert.equal(applyPendingReadToDms([makeDm("d1", 2, "dm2", "2026-12-18T01:02:00.000Z")], dmMap)[0]?.unread, 0);
  assert.equal(applyPendingReadToDms([makeDm("d1", 1, "dm3", "2026-12-18T01:03:00.000Z")], dmMap)[0]?.unread, 1);

});

test("read receipts distinguish sub-millisecond arrivals and do not hide unread without a known head", async () => {
  const store = createReadReceiptStore(memoryStorage(), "owner");
  const sentAt = "2026-12-18T01:02:00.000100Z";
  await store.record({ kind: "chat", conversationId: "c", messageId: "b", sentAt });
  await store.record({ kind: "chat", conversationId: "c", messageId: "a", sentAt });
  await store.clearIfCovered("chat", "c", sentAt, "a");
  const [pending] = await store.list();
  assert.equal(pending?.messageId, "b");
  const map = new Map([["c", pending!]]);
  const newer = makeChat("c", 2, "c", "2026-12-18T01:02:00.000200Z");
  assert.equal(applyPendingReadToChats([newer], map)[0].unreadCount, 2);
  assert.equal(applyPendingReadToChats([{ ...newer, lastMessage: null }], map)[0].unreadCount, 2);
  assert.equal(applyPendingReadToChats([makeChat("c", 2, "c", sentAt)], map)[0].unreadCount, 2);
});

test("a rejected old receipt does not discard a newer queued read", async () => {
  const store = createReadReceiptStore(memoryStorage(), "owner");
  await store.record({ kind: "chat", conversationId: "c", messageId: "old", sentAt: "2026-12-18T01:02:01Z" });
  await store.flush({
    chatClient: { markRead: async () => {
      await store.record({ kind: "chat", conversationId: "c", messageId: "new", sentAt: "2026-12-18T01:02:02Z" });
      throw Object.assign(new Error("old message no longer exists"), { status: 404 });
    } },
  });
  assert.equal((await store.list())[0]?.messageId, "new");
});

test("a storage read failure cannot overwrite pending receipts from another conversation", async () => {
  const backing = memoryStorage();
  let unavailable = false;
  const store = createReadReceiptStore({
    ...backing,
    getItem: key => unavailable ? Promise.reject(new Error("storage busy")) : backing.getItem(key),
  }, "owner");
  await store.record({ kind: "chat", conversationId: "c1", messageId: "m1" });
  unavailable = true;
  await store.record({ kind: "chat", conversationId: "c2", messageId: "m2" });
  unavailable = false;
  assert.deepEqual((await store.list()).map(receipt => receipt.conversationId), ["c1"]);
});

test("pending reads of a chat and of a private conversation with the same id stay apart, the later one of a kind wins", () => {
  const read = (kind: "chat" | "dm", messageId: string) => ({ kind, conversationId: "same", messageId, updatedAt: "2026-12-25T00:00:00Z" });
  const items = [read("chat", "1"), read("dm", "2"), read("chat", "3")];
  assert.equal(pendingReadsOf("chat", items).get("same")?.messageId, "3");
  assert.equal(pendingReadsOf("dm", items).get("same")?.messageId, "2");
  assert.equal(pendingReadsOf("support", items).size, 0);
});
