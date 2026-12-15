import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { withLocalMessages } from "../src/chat/localMessages.ts";
import type { ChatClient } from "../src/chat/client.ts";
import type { LocalStorage } from "../src/chat/offline.ts";
import type { Chat, ChatMessage } from "../../contracts/chat.ts";

function memoryStorage(): LocalStorage {
  const data = new Map<string, string>();
  return {
    async getItem(key) {
      return data.get(key) ?? null;
    },
    async setItem(key, value) {
      data.set(key, value);
    },
    async removeItem(key) {
      data.delete(key);
    },
  };
}

function makeMessage(id: string, index: number): ChatMessage {
  const minute = String(index).padStart(2, "0");
  return {
    id,
    companionId: index % 2 === 0 ? "comp-1" : null,
    sentAt: `2026-12-16T01:${minute}:00.000Z`,
    body: `message-${index}`,
    mentions: [],
    status: "SENT",
    failure: null,
    retryable: false,
  };
}

test("withLocalMessages persists full browsed chat snapshot across cold restart and is not overwritten by listChats summary", async () => {
  const storage = memoryStorage();
  const items = Array.from({ length: 12 }, (_, i) => makeMessage(`m-${i}`, 12 - i));
  const chat: Chat = {
    id: "chat-1",
    direct: true,
    title: "林屿",
    members: [{ companionId: "comp-1", displayName: "林屿", avatar: null }],
    activeAt: items[0]!.sentAt,
    typing: [],
    recording: [],
    replying: false,
    unreadCount: 0,
    lastMessage: items[0]!,
  };

  const onlineClient = {
    listChats: async () => ({ items: [chat] }),
    getChat: async () => ({ chat, items, nextCursor: null }),
  } as unknown as ChatClient;

  const localOnline = withLocalMessages(onlineClient, "owner-1", storage);
  await localOnline.getChat("chat-1");
  await localOnline.listChats();

  // Cold restart offline: listChats and getChat fail, restoreChat must return all 12 messages.
  const offlineClient = {
    listChats: async () => {
      throw new TypeError("Network request failed");
    },
    getChat: async () => {
      throw new TypeError("Network request failed");
    },
  } as unknown as ChatClient;

  const localOffline = withLocalMessages(offlineClient, "owner-1", storage);
  const restored = await localOffline.restoreChat("chat-1");
  assert.ok(restored, "snapshot should exist after cold restart");
  assert.equal(restored.items.length, 12);
  assert.equal(restored.items[0]?.body, "message-12");
  assert.equal(restored.items[11]?.body, "message-1");
});

test("ChatScreen positions TopGlassToast below CHAT_HEADER_HEIGHT so it does not overlap header avatar and title", () => {
  const source = readFileSync(resolve(import.meta.dirname, "../src/chat/ChatScreen.tsx"), "utf8");
  assert.ok(
    source.includes("<TopGlassToast topOffset={CHAT_HEADER_HEIGHT + SPACING.gridGap}"),
    "TopGlassToast must offset below CHAT_HEADER_HEIGHT",
  );
  assert.ok(
    !source.includes("<TopGlassToast topOffset={SPACING.concentricPadding}"),
    "TopGlassToast must not use concentricPadding that overlaps ChatHeader",
  );
});
