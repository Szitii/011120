import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { keysToErase } from "../src/auth/account-data.ts";
import { chatDraftKey, createChatDraftStore, draftsStorageKey } from "../src/chat/draftStore.ts";

describe("in-memory chat drafts", () => {
  it("isolates drafts by account and conversation", () => {
    const store = createChatDraftStore();
    const aliceChat = chatDraftKey("owner-a", { chatId: "chat-1" });
    const aliceOtherChat = chatDraftKey("owner-a", { chatId: "chat-2" });
    const bobChat = chatDraftKey("owner-b", { chatId: "chat-1" });
    assert.ok(aliceChat && aliceOtherChat && bobChat);

    store.write(aliceChat, { text: "晚点再说", mentions: ["companion-1"] });
    store.write(bobChat, { text: "另一个账号", mentions: [] });

    assert.deepEqual(store.read(aliceChat), { text: "晚点再说", mentions: ["companion-1"] });
    assert.deepEqual(store.read(aliceOtherChat), { text: "", mentions: [] });
    assert.deepEqual(store.read(bobChat), { text: "另一个账号", mentions: [] });
  });

  it("requires an account scope before keeping anything", () => {
    assert.equal(chatDraftKey(undefined, { chatId: "chat-1" }), undefined);
    assert.equal(chatDraftKey("owner-a", {}), undefined);

    const store = createChatDraftStore();
    store.write(undefined, { text: "不落盘", mentions: [] });
    assert.deepEqual(store.read(undefined), { text: "", mentions: [] });
  });

  it("carries a companion-only draft onto the resolved chat", () => {
    const store = createChatDraftStore();
    const provisional = chatDraftKey("owner-a", { companionId: "companion-1" });
    const resolved = chatDraftKey("owner-a", { chatId: "chat-9" });
    assert.ok(provisional && resolved);

    store.write(provisional, { text: "还没发出去", mentions: [] });
    const adopted = store.adopt(provisional, resolved);

    assert.deepEqual(adopted, { text: "还没发出去", mentions: [] });
    assert.deepEqual(store.read(resolved), { text: "还没发出去", mentions: [] });
    assert.deepEqual(store.read(provisional), { text: "", mentions: [] });
  });

  it("keeps the resolved chat draft when no provisional text was typed", () => {
    const store = createChatDraftStore();
    const provisional = chatDraftKey("owner-a", { companionId: "companion-1" });
    const resolved = chatDraftKey("owner-a", { chatId: "chat-9" });
    assert.ok(provisional && resolved);

    store.write(resolved, { text: "上次写到一半", mentions: ["companion-2"] });
    const adopted = store.adopt(provisional, resolved);

    assert.deepEqual(adopted, { text: "上次写到一半", mentions: ["companion-2"] });
    assert.deepEqual(store.read(provisional), { text: "", mentions: [] });
  });

  it("removes only the submitted draft and keeps text typed while sending", () => {
    const store = createChatDraftStore();
    const key = chatDraftKey("owner-a", { chatId: "chat-1" });
    assert.ok(key);

    store.write(key, { text: "第一条", mentions: ["companion-1"] });
    // Submitting clears the submitted text right away.
    store.write(key, { text: "", mentions: ["companion-1"] });
    // Typing during the request is kept.
    store.write(key, { text: "发送期间补的一句话", mentions: ["companion-1"] });

    assert.deepEqual(store.read(key), { text: "发送期间补的一句话", mentions: ["companion-1"] });
  });

  it("drops everything when reset", () => {
    const store = createChatDraftStore();
    const key = chatDraftKey("owner-a", { chatId: "chat-1" });
    assert.ok(key);
    store.write(key, { text: "一条草稿", mentions: [] });
    store.clear(key);
    assert.deepEqual(store.read(key), { text: "", mentions: [] });
  });

  it("queries drafts by accountId and chatId via readByChatId without mutating state", () => {
    const store = createChatDraftStore();
    let notifications = 0;
    const unsubscribe = store.subscribe?.(() => { notifications += 1; });

    const aliceChat = chatDraftKey("owner-a", { chatId: "chat-42" });
    const aliceCompanionOnly = chatDraftKey("owner-a", { companionId: "comp-1" });
    assert.ok(aliceChat && aliceCompanionOnly);

    store.write(aliceChat, { text: "草稿内容", mentions: ["comp-1"] });
    store.write(aliceCompanionOnly, { text: "临时草稿", mentions: [] });

    const queried = store.readByChatId("owner-a", "chat-42");
    assert.deepEqual(queried, { text: "草稿内容", mentions: ["comp-1"] });
    // Mutating returned object must not mutate stored draft.
    queried.mentions.push("comp-2");
    assert.deepEqual(store.readByChatId("owner-a", "chat-42"), { text: "草稿内容", mentions: ["comp-1"] });

    assert.deepEqual(store.readByChatId("owner-b", "chat-42"), { text: "", mentions: [] });
    assert.deepEqual(store.readByChatId(undefined, "chat-42"), { text: "", mentions: [] });
    assert.deepEqual(store.readByChatId("owner-a", undefined), { text: "", mentions: [] });

    const beforeClear = notifications;
    store.clear(aliceChat);
    assert.equal(notifications, beforeClear + 1);
    assert.deepEqual(store.readByChatId("owner-a", "chat-42"), { text: "", mentions: [] });
    unsubscribe?.();
  });
});

describe("drafts kept on the phone", () => {
  const ownerId = "owner-a", stored = draftsStorageKey(ownerId);
  const chat = (chatId: string) => chatDraftKey(ownerId, { chatId })!;
  /** `hold`: reading waits until it is released, as on a slow phone. */
  function phone(hold = false) {
    const values = new Map<string, string>();
    let release!: () => void;
    const held = hold ? new Promise<void>(resolve => { release = resolve; }) : undefined;
    let broken = false;
    return { values, release: () => release(), breakReads: (now: boolean) => { broken = now; }, storage: {
      getItem: async (key: string) => { await held; if (broken) throw Error("unreadable"); return values.get(key) ?? null; },
      setItem: async (key: string, value: string) => { values.set(key, value); },
      removeItem: async (key: string) => { values.delete(key); },
      getAllKeys: async () => [...values.keys()],
    } };
  }

  it("brings back what was typed after the app was closed, and forgets what was sent", async () => {
    const { storage, values } = phone();
    const before = createChatDraftStore({ ownerId, storage });
    before.write(chat("1"), { text: "写了很久还没发出去的一大段话", mentions: ["companion-1"] });
    before.write(chat("2"), { text: "另一句", mentions: [] });
    before.write(chat("2"), { text: "", mentions: [] });
    await before.saveDrafts();

    const after = createChatDraftStore({ ownerId, storage });
    await new Promise<void>(resolve => { const stop = after.subscribe!(() => { stop(); resolve(); }); });
    assert.deepEqual(after.read(chat("1")), { text: "写了很久还没发出去的一大段话", mentions: ["companion-1"] });
    assert.deepEqual(after.read(chat("2")), { text: "", mentions: [] });
    after.outbox.clear("1");
    await after.saveDrafts();
    assert.equal(values.has(stored), false, "a deleted chat keeps no draft");
  });

  it("saves by itself a moment after the last key", async () => {
    const { storage, values } = phone();
    createChatDraftStore({ ownerId, storage }).write(chat("1"), { text: "没点别的", mentions: [] });
    assert.equal(values.size, 0);
    await new Promise(resolve => setTimeout(resolve, 600));
    assert.match(values.get(stored)!, /没点别的/);
  });

  it("never puts an old draft over words typed before it was read", async () => {
    const { storage, values, release } = phone(true);
    values.set(stored, JSON.stringify([[chat("1"), { text: "旧的", mentions: [] }], [chat("2"), { text: "也是旧的", mentions: [] }],
      [chat("3"), { text: "已经删掉的会话", mentions: [] }], ["owner-b|chat|1", { text: "别人的", mentions: [] }], [chat("4"), { text: 1 }]]));
    const store = createChatDraftStore({ ownerId, storage });
    store.write(chat("1"), { text: "新打的", mentions: [] });
    store.outbox.clear("3");
    release();
    await store.saveDrafts();
    assert.equal(store.read(chat("1")).text, "新打的");
    assert.equal(store.read(chat("2")).text, "也是旧的");
    assert.deepEqual(JSON.parse(values.get(stored)!).map(([key]: [string]) => key).sort(), [chat("1"), chat("2")]);
  });

  it("does not write over drafts it could not read, and stores nothing once the account has ended", async () => {
    const { storage, values, breakReads } = phone();
    const old = JSON.stringify([[chat("2"), { text: "还在", mentions: [] }]]);
    values.set(stored, old);
    breakReads(true);
    const store = createChatDraftStore({ ownerId, storage });
    store.write(chat("1"), { text: "新打的", mentions: [] });
    await store.saveDrafts();
    assert.equal(values.get(stored), old);
    breakReads(false);
    await store.saveDrafts();
    assert.deepEqual(JSON.parse(values.get(stored)!).length, 2);

    const session = new AbortController();
    const kept = phone();
    const leaving = createChatDraftStore({ ownerId, storage: kept.storage, signal: session.signal });
    leaving.write(chat("1"), { text: "退出前打的", mentions: [] });
    session.abort();
    await leaving.saveDrafts();
    assert.equal(kept.values.size, 0);
    assert.deepEqual(keysToErase([stored], "keep", ownerId), [stored]);
  });
});
