import test from "node:test";
import assert from "node:assert/strict";
import { offlinePages, offlineKey, dmSnapshot } from "../src/chat/offline.ts";
import { createOutboxPersistence } from "../src/chat/outboxPersistence.ts";
import type { DmPage } from "../../contracts/dms.ts";
import { createChatDraftStore } from "../src/chat/draftStore.ts";
import type { ChatClient } from "../src/chat/client.ts";

const page = (id: string) => ({ conversation: { id, other: { id: "peer" }, lastMessage: null }, items: [], next: null }) as unknown as DmPage;
function fixture() {
  const data = new Map<string, string>();
  let readFailures = 0, writeFailures = 0, eraseFails = false;
  const storage = {
    async getItem(key: string) { if (readFailures-- > 0) throw Error("read"); return data.get(key) ?? null; },
    async setItem(key: string, value: string) { if (writeFailures-- > 0) throw Error("write"); data.set(key, value); },
    async removeItem(key: string) { if (eraseFails) throw Error("erase"); data.delete(key); },
    async getAllKeys() { return [...data.keys()]; },
  };
  return { data, storage, failRead: () => { readFailures = 1; }, failWrites: (n: number) => { writeFailures = n; }, failErase: () => { eraseFails = true; } };
}

test("R1 unreadable snapshots cannot replace another conversation and can retry", async () => {
  const f = fixture(), key = offlineKey("r1", "dm");
  f.data.set(key, JSON.stringify([page("A")]));
  const cache = offlinePages(f.storage, key, dmSnapshot);
  f.failRead();
  await cache.put("B", page("B"));
  assert.deepEqual(JSON.parse(f.data.get(key)!).map((p: DmPage) => p.conversation.id), ["A"]);
  await cache.put("B", page("B"));
  assert.deepEqual(JSON.parse(f.data.get(key)!).map((p: DmPage) => p.conversation.id), ["A", "B"]);
});

test("R1 corrupt snapshots are preserved until an explicit clear", async () => {
  const f = fixture(), key = offlineKey("r1", "dm");
  f.data.set(key, "broken");
  const cache = offlinePages(f.storage, key, dmSnapshot);
  await cache.put("B", page("B"));
  assert.equal(f.data.get(key), "broken");
  await cache.clear();
  await cache.put("B", page("B"));
  assert.ok(await cache.read("B"));
});

test("R1 failed erase persists denial across a fresh storage adapter and isolates accounts", async () => {
  const f = fixture(), key = offlineKey("A", "dm"), other = offlineKey("B", "dm");
  f.data.set(key, JSON.stringify([page("secret")]));
  f.data.set(other, JSON.stringify([page("other")]));
  const cache = offlinePages(f.storage, key, dmSnapshot);
  assert.ok(await cache.read("secret"));
  f.failErase();
  // Marker succeeds, snapshot replacement fails.
  const original = f.storage.setItem;
  f.storage.setItem = async (k, v) => { if (k === key) throw Error("full"); await original(k, v); };
  await cache.clear();
  assert.equal(await cache.read("secret"), undefined);
  const fresh = { ...f.storage };
  assert.equal(await offlinePages(fresh, key, dmSnapshot).read("secret"), undefined);
  assert.ok(await offlinePages(fresh, other, dmSnapshot).read("other"));
  f.storage.setItem = original;
  await cache.put("new", page("new"));
  assert.equal(await cache.read("secret"), undefined);
  assert.ok(await cache.read("new"));
});

test("R1 all storage failures still deny same-process reads and aborted sessions", async () => {
  const f = fixture(), key = offlineKey("A", "dm");
  f.data.set(key, JSON.stringify([page("secret")]));
  const controller = new AbortController();
  const cache = offlinePages(f.storage, key, dmSnapshot, controller.signal);
  assert.ok(await cache.read("secret"));
  f.failErase(); f.failWrites(20);
  controller.abort();
  await cache.clear();
  assert.equal(await cache.read("secret"), undefined);
  assert.equal(await offlinePages(f.storage, key, dmSnapshot).read("secret"), undefined);
});

test("R1 outbox retries transient writes and reports persistent failure", async () => {
  const f = fixture(); let notices = 0;
  const queue = createOutboxPersistence(f.storage, "A", async () => true, () => { notices++; });
  const entry = { key: "m", channel: "dm" as const, conversationId: "dm", createdAt: new Date().toISOString(), state: "failed" as const, payload: { kind: "dm" as const, body: "keep" } };
  f.failWrites(1);
  await queue.upsertDm(entry);
  assert.equal(notices, 0);
  f.failWrites(2);
  await assert.rejects(queue.upsertDm({ ...entry, key: "new" }));
  assert.equal(notices, 1);
  assert.equal((await queue.loadRestored())[0].key, "m");
  assert.equal((await createOutboxPersistence(f.storage, "B", async () => true).loadRestored()).length, 0);
});

test("R1 revocation invalidates queued writes and other live readers", async () => {
  const f = fixture(), key = offlineKey("A", "dm");
  const writer = offlinePages(f.storage, key, dmSnapshot);
  await writer.put("old", page("old"));
  const reader = offlinePages(f.storage, key, dmSnapshot);
  assert.ok(await reader.read("old"));
  const late = writer.put("late", page("late"));
  await writer.clear();
  await late;
  assert.equal(await reader.read("old"), undefined);
  assert.equal(await reader.read("late"), undefined);
  await writer.put("fresh", page("fresh"));
  assert.equal(await writer.read("late"), undefined);
  assert.ok(await writer.read("fresh"));
});

test("R1 storage that cannot be listed reports failure and erases nothing", async () => {
  const f = fixture(); let notices = 0;
  const queue = createOutboxPersistence(f.storage, "A", async () => true, () => { notices++; });
  const entry = { key: "one", channel: "dm" as const, conversationId: "dm", createdAt: new Date().toISOString(), state: "failed" as const, payload: { kind: "dm" as const, body: "original" } };
  await queue.upsertDm(entry);
  const before = new Map(f.data);
  const list = f.storage.getAllKeys;
  f.storage.getAllKeys = async () => { throw Error("unreadable"); };
  await assert.rejects(queue.saveConversation("dm", "dm", []));
  assert.equal(notices, 1);
  assert.deepEqual(f.data, before);
  f.storage.getAllKeys = list;
  await queue.upsertDm({ ...entry, key: "two" });
  await queue.removeEntry("dm", "dm", "one");
  assert.deepEqual((await queue.loadRestored()).map(row => row.key), ["two"]);
});

test("R1 separate instances serialize writes, refresh readers and fence late disk completion", async () => {
  const f = fixture(), key = offlineKey("race", "dm");
  const a = offlinePages(f.storage, key, dmSnapshot);
  const b = offlinePages(f.storage, key, dmSnapshot);
  await Promise.all([a.put("a", page("a")), b.put("b", page("b"))]);
  assert.ok(await a.read("b"));
  assert.ok(await b.read("a"));
  const original = f.storage.setItem;
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  f.storage.setItem = async (k, value) => {
    if (k === key) { started.resolve(); await release.promise; }
    await original(k, value);
  };
  const late = a.put("late", page("late"));
  await started.promise;
  const clear = b.clear();
  await new Promise(resolve => setImmediate(resolve));
  release.resolve();
  await Promise.all([late, clear]);
  assert.equal(await offlinePages({ ...f.storage }, key, dmSnapshot).read("late"), undefined);
  await b.put("new", page("new"));
  assert.ok(await a.read("new"));
  assert.equal(await a.read("a"), undefined);
});

test("R1 failed single-thread revocation cannot restore the removed conversation on restart", async () => {
  const f = fixture(), key = offlineKey("single", "dm");
  const cache = offlinePages(f.storage, key, dmSnapshot);
  await cache.put("old", page("old"));
  f.failErase();
  f.failWrites(1);
  await cache.remove("old");
  assert.equal(await offlinePages({ ...f.storage }, key, dmSnapshot).read("old"), undefined);
});


test("R1 clearing a chat while the outbox restores cannot resurrect it or erase a same-ID DM", async () => {
  const f = fixture();
  const persistence = createOutboxPersistence(f.storage, "owner", async () => true);
  const base = { conversationId: "same", state: "failed" as const, createdAt: new Date().toISOString() };
  await persistence.saveConversation("chat", "same", [
    { ...base, key: "chat", channel: "chat", payload: { kind: "text", text: "text", body: "text", mentions: [] } },
  ]);
  await persistence.upsertDm({ ...base, key: "dm", channel: "dm", payload: { kind: "dm", body: "dm" } });
  const store = createChatDraftStore({ persistence });
  const restoring = store.restoreOutbox({} as ChatClient, async () => new ArrayBuffer(0), String);
  store.outbox.clear("same");
  await restoring;
  assert.equal(store.outbox.read("same").length, 0);
  assert.equal(store.dmOutbox.list("same").length, 1);
  assert.deepEqual((await persistence.loadRestored()).map(entry => entry.key), ["dm"]);
});

test("R1 sending during restore preserves unseen failed messages on disk and removes delivered ones", async () => {
  const f = fixture();
  const persistence = createOutboxPersistence(f.storage, "owner", async () => true);
  await persistence.saveConversation("chat", "room", [
    { conversationId: "room", state: "failed", createdAt: new Date().toISOString(),
      key: "old", channel: "chat", payload: { kind: "text", text: "old", body: "old", mentions: [] } },
  ]);
  const store = createChatDraftStore({ persistence });
  const restoring = store.restoreOutbox({} as ChatClient, async () => new ArrayBuffer(0), String);
  store.outbox.enqueue("room", { key: "new", text: "new", body: "new", mentions: [] },
    async () => ({} as Awaited<ReturnType<ChatClient["sendMessage"]>>), String);
  await restoring;
  assert.deepEqual(store.outbox.read("room").map(row => row.key), ["old"]);
  assert.deepEqual((await persistence.loadRestored()).map(entry => entry.key), ["old"]);
});
