import { confirmDm } from "../src/dms/receipt.ts";
import assert from "node:assert/strict";
import test from "node:test";
import type { ChatClient } from "../src/chat/client.ts";
import { createChatDraftStore } from "../src/chat/draftStore.ts";
import {
  createOutboxPersistence,
  MISSING_ATTACHMENT_REASON,
  outboxStorageKey,
  restorePersistedOutboxEntries,
  type OutboxStorage,
} from "../src/chat/outboxPersistence.ts";
import {
  createPushUnbindCompensation,
  MAX_PUSH_UNBIND_RETRIES,
  PUSH_UNBIND_COMPENSATION_KEY,
  unbindBackoffMs,
} from "../src/push/unbindCompensation.ts";

function memoryStorage(): OutboxStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    async getItem(key: string) { return data.get(key) ?? null; },
    async setItem(key: string, value: string) { data.set(key, value); },
    async removeItem(key: string) { data.delete(key); },
    async getAllKeys() { return [...data.keys()]; },
  };
}

test("cross-restart outbox restores text, reply, DM, and valid/missing attachments without auto-sending", async () => {
  const storage = memoryStorage();
  const validFiles = new Set(["file:///valid-photo.jpg", "file:///valid-voice.m4a"]);
  const fileExists = async (uri: string) => validFiles.has(uri);

  // Simulate previous session writing queued/sending/failed entries across chat & dm
  const persistence = createOutboxPersistence(storage, "owner-1", fileExists);
  await persistence.saveConversation("chat", "chat-1", [
    {
      key: "k-text",
      channel: "chat",
      conversationId: "chat-1",
      createdAt: "2026-12-16T00:00:00.000Z",
      state: "sending",
      payload: { kind: "text", body: "你好", text: "你好", mentions: [], replyId: "m0" },
    },
    {
      key: "k-photo-ok",
      channel: "chat",
      conversationId: "chat-1",
      createdAt: "2026-12-16T00:00:01.000Z",
      state: "failed",
      payload: {
        kind: "message",
        body: "",
        text: "",
        mentions: [],
        sentAt: "2026-12-16T00:00:01.000Z",
        images: [{ previewUri: "file:///valid-photo.jpg", path: "p1.jpg", contentType: "image/jpeg" }],
      },
    },
    {
      key: "k-photo-missing",
      channel: "chat",
      conversationId: "chat-1",
      createdAt: "2026-12-16T00:00:02.000Z",
      state: "sending",
      payload: {
        kind: "favorite",
        body: "[011120 收藏表情 v1]",
        text: "",
        mentions: [],
        sentAt: "2026-12-16T00:00:02.000Z",
        images: [{ previewUri: "file:///expired-sticker.png", path: "s1.png", contentType: "image/png" }],
      },
    },
    {
      key: "k-voice-missing",
      channel: "chat",
      conversationId: "chat-1",
      createdAt: "2026-12-16T00:00:03.000Z",
      state: "sending",
      payload: { kind: "voice", input: { audio: "", durationMs: 2500, mime: "audio/mp4" } },
    },
  ]);
  await persistence.saveConversation("dm", "dm-1", [
    {
      key: "k-dm",
      channel: "dm",
      conversationId: "dm-1",
      createdAt: "2026-12-16T00:00:04.000Z",
      state: "failed",
      reason: "网络未连接",
      payload: { kind: "dm", body: "私信重发" },
    },
  ]);

  let sendCalls = 0;
  const fakeClient = {
    sendMessage: async () => { sendCalls += 1; throw new Error("must not auto-send"); },
    sendVoice: async () => { sendCalls += 1; throw new Error("must not auto-send"); },
  } as unknown as ChatClient;

  // Cold restart into owner-1
  const store = createChatDraftStore({ ownerId: "owner-1", storage, fileExists });
  await store.restoreOutbox(fakeClient, async () => new ArrayBuffer(0), () => "err");

  // Must NEVER auto-send on startup
  assert.equal(sendCalls, 0);

  const textRows = store.outbox.read("chat-1");
  assert.equal(textRows.length, 1);
  assert.equal(textRows[0].state, "failed");
  assert.equal(textRows[0].replyId, "m0");

  const mediaRows = store.mediaOutbox.list("chat-1");
  assert.equal(mediaRows.length, 3);
  const okPhoto = mediaRows.find(r => r.request.key === "k-photo-ok");
  const missingPhoto = mediaRows.find(r => r.request.key === "k-photo-missing");
  const missingVoice = mediaRows.find(r => r.request.key === "k-voice-missing");
  assert.equal(okPhoto?.state, "failed");
  assert.equal(okPhoto?.retryable, true);
  assert.equal(missingPhoto?.state, "failed");
  assert.equal(missingPhoto?.retryable, false);
  assert.equal(missingPhoto?.reason, MISSING_ATTACHMENT_REASON);
  assert.equal(missingVoice?.state, "failed");
  assert.equal(missingVoice?.retryable, false);
  assert.equal(missingVoice?.reason, MISSING_ATTACHMENT_REASON);

  const dmRows = store.dmOutbox.list("dm-1");
  assert.equal(dmRows.length, 1);
  assert.equal(dmRows[0].state, "failed");
  assert.equal(dmRows[0].body, "私信重发");

  // Account isolation: owner-2 sees nothing from owner-1
  const otherStore = createChatDraftStore({ ownerId: "owner-2", storage, fileExists });
  await otherStore.restoreOutbox(fakeClient, async () => new ArrayBuffer(0), () => "err");
  assert.equal(otherStore.outbox.read("chat-1").length, 0);
  assert.equal(otherStore.mediaOutbox.list("chat-1").length, 0);
  assert.equal(otherStore.dmOutbox.list("dm-1").length, 0);

  // Removing / clearing cleans up persisted storage
  store.outbox.removeFailed("chat-1", "k-text");
  store.dmOutbox.remove("dm-1", "k-dm");
  await store.clearPersistedOutbox();
  assert.deepEqual([...storage.data.keys()], []);

  // Direct pure check on restorePersistedOutboxEntries
  const direct = await restorePersistedOutboxEntries([
    {
      key: "v-ok",
      channel: "chat",
      conversationId: "c2",
      createdAt: "2026-12-16T00:00:00.000Z",
      state: "sending",
      payload: { kind: "voice", input: { audio: "UklGRg==", durationMs: 1200, mime: "audio/mp4" } },
    },
  ], fileExists);
  assert.equal(direct[0].state, "failed");
  assert.equal(direct[0].retryable, true);
});

test("push unbind compensation retries with backoff, drops after max retries, and prevents mis-unbind after re-login", async () => {
  const storage = memoryStorage();
  const comp = createPushUnbindCompensation(storage);

  // 1. Logout unbind fails -> records lightweight entry without accessToken
  const t0 = Date.parse("2026-12-16T00:00:00.000Z");
  await comp.recordFailure({ installationId: "inst-1", baseUrl: "https://api.test/" }, t0);
  const raw = storage.data.get(PUSH_UNBIND_COMPENSATION_KEY) ?? "";
  assert.equal(raw.includes("Bearer"), false);
  assert.equal((await comp.listPending()).length, 1);

  // 2. Before backoff elapses, non-forced flush skips execution
  let attempts = 0;
  const early = await comp.flush(async () => { attempts += 1; return "done"; }, { nowMs: t0 + 1000 });
  assert.equal(attempts, 0);
  assert.equal(early.remaining, 1);

  // 3. After backoff elapses, retry failure increments retryCount
  const t1 = t0 + unbindBackoffMs(0) + 1;
  const retried = await comp.flush(async () => { attempts += 1; return "retry"; }, { nowMs: t1 });
  assert.equal(attempts, 1);
  assert.equal(retried.remaining, 1);
  assert.equal((await comp.listPending())[0].retryCount, 1);

  // 4. Anti-mis-unbind: if a new login binds the same installationId, pending unbind is cancelled
  await comp.markDeviceBound("inst-1", t1 + 500);
  assert.equal((await comp.listPending()).length, 0);
  const afterRelogin = await comp.flush(async () => { attempts += 1; return "done"; }, { nowMs: t1 + 100_000, force: true });
  assert.equal(attempts, 1);
  assert.equal(afterRelogin.remaining, 0);

  // 5. Max retries exhaustion drops entry cleanly
  await comp.recordFailure({ installationId: "inst-2", baseUrl: "https://api.test" }, t0);
  for (let i = 0; i < MAX_PUSH_UNBIND_RETRIES; i++) {
    await comp.flush(async () => "retry", { nowMs: t0 + 1_000_000 * (i + 1), force: true });
  }
  assert.equal((await comp.listPending()).length, 0);
});

test("a phone that signed out unheard stops taking notifications by itself, tried until it worked or somebody signed in", async () => {
  const storage = memoryStorage();
  const comp = createPushUnbindCompensation(storage);
  let calls = 0, offline = true;
  const silence = async () => { calls++; if (offline) throw new Error("Unregistering for notifications failed"); };
  assert.equal(await comp.silencePhone(silence), true);
  assert.equal(calls, 0);

  await comp.recordFailure({ installationId: "inst-1", baseUrl: "https://api.test" });
  assert.equal(await comp.silencePhone(silence), false);
  // The server gave up on being told, or was told by the next account: neither says the phone is quiet.
  await comp.flush(async () => "drop", { force: true });
  // The app was closed and opened again.
  offline = false;
  assert.equal(await createPushUnbindCompensation(storage).silencePhone(silence), true);
  assert.equal(await comp.silencePhone(silence), true);
  assert.equal(calls, 2);
  assert.equal(storage.data.size, 0);

  await comp.recordFailure({ installationId: "inst-1", baseUrl: "https://api.test" });
  await comp.markDeviceBound("inst-1");
  assert.equal(await comp.silencePhone(silence), true);
  assert.equal(calls, 2);
});

const savedDm = {
  key: "dm-key", channel: "dm", conversationId: "dm-1", state: "sending",
  createdAt: "2026-12-16T00:00:00.000Z", payload: { kind: "dm", body: "待确认" },
} as const;

test("an unreadable old snapshot stays untouched, never blocks new messages and moves over once it can be read", async () => {
  const storage = memoryStorage();
  const key = outboxStorageKey("owner");
  const original = JSON.stringify([savedDm]);
  storage.data.set(key, original);
  const persistence = createOutboxPersistence(storage, "owner", async () => true);
  const read = storage.getItem;
  storage.getItem = async name => {
    if (name === key) throw new Error("read failed");
    return read(name);
  };
  const fresh = { ...savedDm, conversationId: "dm-2", key: "fresh" };
  await persistence.upsertDm(fresh);
  await persistence.removeEntry("dm", "dm-2", "absent");
  await persistence.clearConversation("dm", "dm-3");
  assert.equal(storage.data.get(key), original);
  assert.deepEqual((await persistence.loadRestored()).map(row => row.key), ["fresh"]);
  assert.equal(persistence.isComplete(), false);
  storage.getItem = read;
  assert.deepEqual((await persistence.loadRestored()).map(row => row.key).sort(), [savedDm.key, "fresh"]);
  assert.equal(persistence.isComplete(), true);
  assert.equal(storage.data.has(key), false);
});

test("a damaged old snapshot is left as it is and new messages are still stored", async () => {
  for (const invalid of ["[", "{}", ""]) {
    const storage = memoryStorage();
    storage.data.set(outboxStorageKey("owner"), invalid);
    const persistence = createOutboxPersistence(storage, "owner", async () => true);
    await persistence.upsertDm(savedDm);
    assert.equal(storage.data.get(outboxStorageKey("owner")), invalid);
    assert.deepEqual((await persistence.loadRestored()).map(row => row.key), [savedDm.key]);
  }
});

test("moving the old snapshot is all or nothing when the phone is full", async () => {
  const storage = memoryStorage();
  const key = outboxStorageKey("owner");
  const original = JSON.stringify([savedDm, { ...savedDm, key: "second" }]);
  storage.data.set(key, original);
  const write = storage.setItem;
  storage.setItem = async (name, value) => {
    if (name.endsWith(":second")) throw new Error("full");
    return write(name, value);
  };
  const persistence = createOutboxPersistence(storage, "owner", async () => true);
  assert.deepEqual(await persistence.loadRestored(), []);
  assert.deepEqual([...storage.data], [[key, original]]);
  storage.setItem = write;
  assert.equal((await persistence.loadRestored()).length, 2);
  assert.equal(storage.data.has(key), false);
});

test("a voice message that cannot be stored or read back takes no other message with it", async () => {
  const storage = memoryStorage();
  const base = { channel: "chat" as const, conversationId: "chat-1", state: "failed" as const };
  const text = { ...base, key: "text", createdAt: "2026-12-16T00:00:00.000Z",
    payload: { kind: "text" as const, body: "你好", text: "你好", mentions: [] } };
  const voice = { ...base, key: "voice", createdAt: "2026-12-16T00:00:01.000Z",
    payload: { kind: "voice" as const, input: { audio: "UklGRg==", durationMs: 1000, mime: "audio/mp4" as const } } };
  let notices = 0;
  const persistence = createOutboxPersistence(storage, "owner", async () => true, () => { notices++; });
  const write = storage.setItem;
  storage.setItem = async (name, value) => {
    if (name.endsWith(":voice")) throw new Error("too large");
    return write(name, value);
  };
  await assert.rejects(persistence.saveConversation("chat", "chat-1", [voice, text]), /too large/);
  assert.equal(notices, 1);
  assert.deepEqual((await persistence.loadRestored()).map(row => row.key), ["text"]);
  storage.setItem = write;
  await persistence.saveConversation("chat", "chat-1", [voice, text]);
  assert.deepEqual((await persistence.loadRestored()).map(row => row.key), ["text", "voice"]);
  const read = storage.getItem;
  storage.getItem = async name => {
    if (name.endsWith(":voice")) throw new Error("row too big");
    return read(name);
  };
  // A row nobody could read is not lost when its conversation is saved again.
  const store = createChatDraftStore({ persistence });
  await store.restoreOutbox({} as ChatClient, async () => new ArrayBuffer(0), String);
  store.outbox.removeFailed("chat-1", "text");
  storage.getItem = read;
  assert.deepEqual((await persistence.loadRestored()).map(row => row.key), ["voice"]);
});

test("after the account has signed out nothing more is written", async () => {
  const storage = memoryStorage();
  const session = new AbortController();
  let notices = 0;
  const persistence = createOutboxPersistence(storage, "owner", async () => true, () => { notices++; }, session.signal);
  await persistence.upsertDm(savedDm);
  storage.data.clear();
  session.abort();
  await assert.rejects(persistence.upsertDm(savedDm));
  assert.equal(storage.data.size, 0);
  assert.equal(notices, 0);
});

test("bad image and failure metadata do not block valid rows or a second restore after a read failure", async () => {
  const storage = memoryStorage();
  const key = outboxStorageKey("owner");
  const image = {
    ...savedDm, key: "bad-image", channel: "chat", conversationId: "chat-1",
    payload: { kind: "message", body: "", text: "", mentions: [], images: [null], sentAt: savedDm.createdAt },
  };
  storage.data.set(key, JSON.stringify([image, { ...savedDm, key: "bad-reason", reason: 123 }, savedDm]));
  const read = storage.getItem;
  storage.getItem = async () => { throw new Error("unavailable"); };
  const store = createChatDraftStore({ storage, ownerId: "owner" });
  const restore = () => store.restoreOutbox({} as ChatClient, async () => new ArrayBuffer(0), () => "err");
  await restore();
  assert.equal(store.dmOutbox.list("dm-1").length, 0);
  storage.getItem = read;
  await restore();
  assert.equal(store.mediaOutbox.list("chat-1").length, 0);
  assert.deepEqual(store.dmOutbox.list("dm-1").map(row => row.key), ["bad-reason", savedDm.key]);
});

test("a transient read failure retries once and preserves both conversations", async () => {
  const storage = memoryStorage();
  storage.data.set(outboxStorageKey("owner"), JSON.stringify([savedDm]));
  const read = storage.getItem;
  let attempts = 0;
  storage.getItem = async key => {
    if (++attempts === 1) throw new Error("temporary");
    return read(key);
  };
  const persistence = createOutboxPersistence(storage, "owner", async () => true);
  await persistence.saveConversation("dm", "dm-2", [{ ...savedDm, conversationId: "dm-2", key: "second" }]);
  assert.equal(attempts, 2);
  assert.deepEqual((await persistence.loadRestored()).map(row => row.key), [savedDm.key, "second"]);
});

for (const action of ["add", "update", "remove", "clear", "logout"] as const) {
  test(`DM recovery preserves concurrent changes: ${action}`, async () => {
    const storage = memoryStorage();
    const id = savedDm.conversationId;
    const a = { ...savedDm, state: "failed" };
    storage.data.set(outboxStorageKey("one"), JSON.stringify([a, { ...a, key: "old" }]));
    const started = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    const read = storage.getItem;
    storage.getItem = async key => {
      started.resolve();
      await gate.promise;
      return read(key);
    };
    const open = (ownerId = "one") => createChatDraftStore({ storage, ownerId });
    const restore = (store: ReturnType<typeof open>) =>
      store.restoreOutbox({} as ChatClient, async () => new ArrayBuffer(0), String);
    const store = open();
    const pending = restore(store);
    await started.promise;
    const row = { key: "B", body: "新消息", createdAt: savedDm.createdAt, state: "failed", reason: "离线" } as const;
    store.dmOutbox.upsert(id, row);
    if (action === "update") store.dmOutbox.upsert(id, { ...row, key: a.key, state: "sending" });
    if (action === "remove") store.dmOutbox.remove(id, a.key);
    if (action === "clear") store.dmOutbox.clear(id);
    const cleared = action === "logout" ? store.clearPersistedOutbox() : undefined;
    gate.resolve();
    await Promise.all([pending, cleared]);
    const reopened = open();
    const other = open("two");
    await Promise.all([restore(reopened), restore(other)]);
    assert.deepEqual(other.dmOutbox.list(id), []);
    const expected = action === "clear" || action === "logout" ? [] :
      action === "remove" ? ["B", "old"] : ["B", a.key, "old"];
    for (const current of [store, reopened]) {
      const rows = current.dmOutbox.list(id);
      assert.deepEqual(rows.map(item => item.key).sort(), expected);
      if (action === "update") {
        const updated = rows.find(item => item.key === a.key);
        assert.equal(updated?.body, row.body);
        assert.equal(updated?.state, current === store ? "sending" : "failed");
      }
    }
  });
}

test("离页后私信回执按原键清理，乱序成功不清除其他失败项", async () => {
  const storage = memoryStorage();
  const open = () => createChatDraftStore({ storage, ownerId: "late" });
  const { dmOutbox } = open();
  const pending = "recipient:test";
  const id = "dm";
  const row = { body: "测试", createdAt: savedDm.createdAt, state: "failed", reason: "超时" } as const;
  for (const scope of [pending, id]) {
    for (const key of ["A", "B", "C"]) dmOutbox.upsert(scope, { ...row, key });
  }
  const receipt = { conversation: { id } };
  const late = Promise.withResolvers<typeof receipt>();
  const first = confirmDm(late.promise, dmOutbox, pending, "A");
  await confirmDm(Promise.resolve(receipt), dmOutbox, pending, "B");
  await assert.rejects(confirmDm(Promise.reject(new Error("超时")), dmOutbox, pending, "C"));
  assert.deepEqual(dmOutbox.list(id).map(row => row.key), ["C", "A"]);
  late.resolve(receipt);
  await first;
  const reopened = open();
  await reopened.restoreOutbox({} as ChatClient, async () => new ArrayBuffer(0), String);
  for (const scope of [pending, id]) {
    assert.deepEqual(reopened.dmOutbox.list(scope).map(row => row.key), ["C"]);
  }
});
