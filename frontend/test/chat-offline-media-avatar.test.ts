import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createChatDraftStore } from "../src/chat/draftStore.ts";
import type { ChatClient } from "../src/chat/client.ts";
import { MISSING_ATTACHMENT_REASON, type OutboxStorage } from "../src/chat/outboxPersistence.ts";
import type { ChatSendResult } from "../../contracts/chat.ts";

function memoryStorage(): OutboxStorage {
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

test("ChatScreen renders owner ChatAvatar for pending/failed textRows and mediaRows", () => {
  const source = readFileSync(resolve(import.meta.dirname, "../src/chat/ChatScreen.tsx"), "utf8");
  const headerStart = source.indexOf("ListHeaderComponent={<>");
  const emptyStart = source.indexOf("ListEmptyComponent=");
  assert.ok(headerStart > 0 && emptyStart > headerStart, "ListHeaderComponent block should exist");
  const headerBlock = source.slice(headerStart, emptyStart);

  const avatarMatches = headerBlock.match(/<ChatAvatar\s+entityId=\{ownerId\}\s+name=\{ownerName\}\s+owner\s+avatar=\{ownerAvatar\}\s+size=\{32\}/g);
  assert.equal(avatarMatches?.length, 2, "both textRows and mediaRows must render owner ChatAvatar");
  assert.ok(headerBlock.includes("failureButton(row.key)"), "textRows must render left failure button");
  assert.ok(headerBlock.includes("failureButton(request.key)"), "mediaRows must render left failure button");
  assert.ok(headerBlock.includes("previewUri={previewUri}"), "mediaRows must render local previewUri");
});

test("offline photo send enters mediaOutbox immediately, retries online, and restores across restart", async () => {
  const storage = memoryStorage();
  const availableFiles = new Set<string>(["file:///tmp/offline-photo.jpg"]);
  let offline = true;
  const sentKeys: string[] = [];

  const makeClient = (): ChatClient =>
    ({
      imageStorage: {
        upload: async () => {
          if (offline) throw new TypeError("Network request failed");
        },
        remove: async () => {},
        read: async () => new Blob(),
      },
      sendMessage: async (_id: string, _body: string, _mentions: string[], key: string) => {
        sentKeys.push(key);
        return {} as ChatSendResult;
      },
    }) as unknown as ChatClient;

  const store1 = createChatDraftStore({
    ownerId: "owner-1",
    storage,
    fileExists: async uri => availableFiles.has(uri),
  });

  const request = {
    kind: "message" as const,
    key: "offline-photo-1",
    body: "",
    text: "",
    mentions: [],
    sentAt: "2026-12-16T02:50:00.000Z",
    images: [
      {
        previewUri: "file:///tmp/offline-photo.jpg",
        contentType: "image/jpeg",
        input: { path: "chat/00000000-0000-4000-8000-000000000001.jpg", width: 120, height: 90 },
      },
    ],
  };

  const pendingPromise = store1.mediaOutbox.send("chat-1", request, makeClient(), async () => new ArrayBuffer(16), String);
  const immediate = store1.mediaOutbox.list("chat-1");
  assert.equal(immediate.length, 1);
  assert.equal(immediate[0]?.state, "sending");
  assert.equal(immediate[0]?.request.kind === "message" && immediate[0].request.images[0]?.previewUri, "file:///tmp/offline-photo.jpg");

  await assert.rejects(pendingPromise);
  await new Promise(resolveDelay => setTimeout(resolveDelay, 0));

  const failed = store1.mediaOutbox.list("chat-1");
  assert.equal(failed.length, 1);
  assert.equal(failed[0]?.state, "failed");
  assert.equal(failed[0]?.retryable, true);

  // Restart with file intact -> restores as failed + retryable, then one-tap retry succeeds when online.
  const store2 = createChatDraftStore({
    ownerId: "owner-1",
    storage,
    fileExists: async uri => availableFiles.has(uri),
  });
  await store2.restoreOutbox(makeClient(), async () => new ArrayBuffer(16), String);
  const restored = store2.mediaOutbox.list("chat-1");
  assert.equal(restored.length, 1);
  assert.equal(restored[0]?.state, "failed");
  assert.equal(restored[0]?.retryable, true);

  offline = false;
  await store2.mediaOutbox.retry("chat-1", "offline-photo-1");
  assert.deepEqual(sentKeys, ["offline-photo-1"]);
  assert.equal(store2.mediaOutbox.list("chat-1").length, 0);

  // Restart when local file disappeared -> restores as non-retryable with reselect hint.
  const store3 = createChatDraftStore({
    ownerId: "owner-1",
    storage,
    fileExists: async () => false,
  });
  const brokenPromise = store3.mediaOutbox.send("chat-2", { ...request, key: "offline-photo-2" }, makeClient(), async () => new ArrayBuffer(16), String);
  offline = true;
  await assert.rejects(brokenPromise);
  await new Promise(resolveDelay => setTimeout(resolveDelay, 0));

  const store4 = createChatDraftStore({
    ownerId: "owner-1",
    storage,
    fileExists: async () => false,
  });
  await store4.restoreOutbox(makeClient(), async () => new ArrayBuffer(16), String);
  const missing = store4.mediaOutbox.list("chat-2");
  assert.equal(missing.length, 1);
  assert.equal(missing[0]?.state, "failed");
  assert.equal(missing[0]?.retryable, false);
  assert.equal(missing[0]?.reason, MISSING_ATTACHMENT_REASON);
});
