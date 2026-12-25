import assert from "node:assert/strict";
import test from "node:test";
import type { DmConversation, DmMessage, DmSendResult } from "../../contracts/dms.ts";
import type { ChatClient } from "../src/chat/client.ts";
import { chatDraftKey, createChatDraftStore, type DmOutboxRow } from "../src/chat/draftStore.ts";
import { applyPendingReadToDms, createReadReceiptStore } from "../src/chat/readReceiptCompensation.ts";
import { dmRowsInOrder, drainDms, recipientOutboxId, withoutUnderWay } from "../src/dms/receipt.ts";
import { mutedChats, patchChatPreferences, type ChatPreferenceMap } from "../src/messages/chat-preference-model.ts";
import { hideBlockedDms, hideDm, hideDmWith } from "../src/messages/hide-dm.ts";
import { mergeMixedInboxRows } from "../src/messages/mixed-inbox.ts";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: async (key: string) => data.get(key) ?? null,
    setItem: async (key: string, value: string) => { data.set(key, value); },
    removeItem: async (key: string) => { data.delete(key); },
    getAllKeys: async () => [...data.keys()],
  };
}
const queued = (body: string, second: number): DmOutboxRow =>
  ({ key: body, body, recipientId: "friend", createdAt: new Date(Date.UTC(2026, 11, 24, 0, 0, second)).toISOString(), state: "queued", reason: "" });
const sent = (body: string): DmSendResult => ({
  conversation: { id: "dm" } as DmConversation,
  message: { id: `m-${body}`, body } as DmMessage,
});
const refusal = (code: string) => Object.assign(new Error(code), { code });

test("the first message to a person makes the conversation, the ones written meanwhile follow in their order", async () => {
  const storage = memoryStorage(), store = createChatDraftStore({ storage, ownerId: "one" });
  const { dmOutbox: outbox } = store, name = recipientOutboxId("friend");
  const calls: string[] = [], first = Promise.withResolvers<DmSendResult>();
  const client = {
    start: (input: { body?: string }) => { calls.push(`start ${input.body}`); return first.promise; },
    send: async (id: string, input: { body?: string }) => { calls.push(`${id} ${input.body}`); return sent(input.body!); },
  };
  const drain = (id = name) => drainDms({ outbox, name: id, client, describe: String });
  outbox.upsert(name, queued("one", 1));
  const running = drain();
  outbox.upsert(name, queued("two", 2));
  outbox.upsert(name, queued("three", 3));
  await drain();
  assert.deepEqual(calls, ["start one"]);
  assert.deepEqual(dmRowsInOrder(outbox.list(name)).map(row => [row.body, row.state]), [["one", "sending"], ["two", "queued"], ["three", "queued"]]);
  first.resolve(sent("one"));
  await running;
  assert.deepEqual(calls, ["start one", "dm two", "dm three"]);
  assert.deepEqual([outbox.list(name), outbox.list("dm")], [[], []]);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual([...storage.data.keys()].filter(key => key.includes("friend") || key.includes("three")), []);
});

test("once the first message made the conversation, a later one that fails waits in it", async () => {
  const { dmOutbox: outbox } = createChatDraftStore(), name = recipientOutboxId("friend");
  outbox.upsert(name, queued("one", 1));
  outbox.upsert(name, queued("two", 2));
  await drainDms({ outbox, name, client: { start: async () => sent("one"), send: async () => { throw new Error("offline"); } }, describe: String });
  assert.deepEqual(outbox.list("dm").map(row => [row.body, row.state]), [["two", "failed"]]);
});

test("an unanswered request stops the queue; refused words are marked; other failures do not hold back the rest", async () => {
  const { dmOutbox: outbox } = createChatDraftStore();
  const rows = () => dmRowsInOrder(outbox.list("dm")).map(row => [row.body, row.state, row.reason, row.refused]);
  const calls: string[] = [];
  const fail = (code: string | undefined) => ({
    start: async () => { throw new Error("there is a conversation"); },
    send: async (_id: string, input: { body?: string }) => {
      calls.push(input.body!);
      if (code && input.body === "one") throw refusal(code);
      return sent(input.body!);
    },
  });
  const run = async (code: string) => {
    outbox.clear("dm");
    calls.length = 0;
    for (const [index, body] of ["one", "two"].entries()) outbox.upsert("dm", queued(body, index));
    await drainDms({ outbox, name: "dm", conversationId: "dm", client: fail(code), describe: error => (error as Error).message });
  };
  await run("DM_REQUEST_PENDING");
  assert.deepEqual(calls, ["one"]);
  assert.deepEqual(rows(), [["one", "failed", "DM_REQUEST_PENDING", undefined], ["two", "failed", "DM_REQUEST_PENDING", undefined]]);
  for (const code of ["DM_CONTENT_BLOCKED", "CONTENT_NOT_ALLOWED"]) {
    await run(code);
    assert.deepEqual([calls, rows()], [["one", "two"], [["one", "failed", code, true]]]);
  }
  await run("DM_LIMIT");
  assert.deepEqual([calls, rows()], [["one", "two"], [["one", "failed", "DM_LIMIT", undefined]]]);
});

test("a message whose conversation was cleared while it was on its way does not come back", async () => {
  const { dmOutbox: outbox } = createChatDraftStore();
  const answer = Promise.withResolvers<DmSendResult>();
  outbox.upsert("dm", queued("one", 1));
  const running = drainDms({ outbox, name: "dm", conversationId: "dm", client: { send: () => answer.promise, start: () => answer.promise }, describe: String });
  outbox.clear("dm");
  answer.reject(new Error("offline"));
  await running;
  assert.deepEqual(outbox.list("dm"), []);
});

test("what waited for a person belongs to the conversation from then on, on disk too", async () => {
  const storage = memoryStorage();
  const open = () => createChatDraftStore({ storage, ownerId: "one" });
  const restored = async () => {
    const store = open();
    await store.restoreOutbox({} as ChatClient, async () => new ArrayBuffer(0), String);
    return store.dmOutbox;
  };
  const name = recipientOutboxId("friend"), store = open();
  store.dmOutbox.upsert(name, { ...queued("one", 1), state: "failed", reason: "offline" });
  store.dmOutbox.upsert(name, { ...queued("two", 2), state: "failed", reason: "offline" });
  store.dmOutbox.adopt(name, "dm");
  assert.deepEqual(dmRowsInOrder(store.dmOutbox.list("dm")).map(row => row.body), ["one", "two"]);
  assert.equal(store.dmOutbox.list(name), store.dmOutbox.list("dm"));
  const later = await restored();
  assert.deepEqual([later.list(name).length, dmRowsInOrder(later.list("dm")).map(row => row.body)], [0, ["one", "two"]]);

  // The conversation was found before the phone was read.
  storage.data.clear();
  open().dmOutbox.upsert(name, { ...queued("kept", 1), state: "failed", reason: "offline" });
  const early = open();
  early.dmOutbox.adopt(name, "dm");
  await early.restoreOutbox({} as ChatClient, async () => new ArrayBuffer(0), String);
  assert.deepEqual(early.dmOutbox.list("dm").map(row => row.body), ["kept"]);
  early.dmOutbox.remove("dm", "kept");
  assert.deepEqual((await restored()).list(name), []);
});

test("private messages and the team's conversation have drafts of their own, a person's moves to the conversation", () => {
  const store = createChatDraftStore();
  const person = chatDraftKey("one", { recipientId: "x" }), conversation = chatDraftKey("one", { dmId: "x" }), team = chatDraftKey("one", { support: true });
  assert.equal(new Set([person, conversation, team, chatDraftKey("one", { chatId: "x" }), chatDraftKey("one", { companionId: "x" })]).size, 5);
  store.write(person, { text: "写到一半", mentions: [] });
  assert.equal(store.adopt(person, conversation).text, "写到一半");
  assert.deepEqual([store.read(person).text, store.read(conversation).text, store.read(team).text], ["", "写到一半", ""]);
});

const conversation = (unread: number): DmConversation => ({
  id: "dm", state: "OPEN", requestedByMe: false, canSend: true, unread,
  other: { id: "friend", kind: "HUMAN", displayName: "朋友", handle: "friend", bio: "", avatar: null, closed: false },
  lastMessage: { id: "m2", conversationId: "dm", senderId: "friend", mine: false, body: "在吗", share: null, sentAt: "2026-12-24T00:00:02Z" },
  createdAt: "2026-12-24T00:00:00Z", updatedAt: "2026-12-24T00:00:02Z",
});

for (const online of [true, false]) test(`deleting a conversation with unread messages takes the row away at once, ${online ? "online" : "offline"}`, async () => {
  const readReceipts = createReadReceiptStore(memoryStorage(), "one");
  let prefs: ChatPreferenceMap = {};
  const marked: string[] = [];
  const rows = (dm: DmConversation) => mergeMixedInboxRows([], applyPendingReadToDms([dm], new Map(readReceipts.peek().map(item => [item.conversationId, item]))), prefs, undefined).length;
  const deps = {
    readReceipts,
    hide: async (key: string, patch: ChatPreferenceMap[string]) => {
      prefs = patchChatPreferences(prefs, key, patch);
      assert.equal(rows(conversation(2)), 0);
    },
    client: {
      markRead: async (id: string, messageId: string) => {
        marked.push(`${id} ${messageId}`);
        if (!online) throw new TypeError("offline");
        return conversation(0);
      },
    },
  };
  assert.equal(rows(conversation(2)), 1);
  await hideDm(conversation(2), deps);
  assert.deepEqual(marked, ["dm m2"]);
  assert.deepEqual([rows(conversation(online ? 0 : 2)), readReceipts.peek().length], [0, online ? 0 : 1]);
  const next = conversation(1);
  next.lastMessage = { ...next.lastMessage!, id: "m3", sentAt: "2026-12-24T00:00:03Z" };
  assert.equal(rows(next), 1);
});

test("the conversation of a blocked person is found among the known ones, else on the server; without one nothing happens", async () => {
  const readReceipts = createReadReceiptStore(memoryStorage(), "one");
  const hidden: string[] = [];
  const deps = (known: boolean, listed: DmConversation[]) => ({
    readReceipts,
    hide: async (key: string) => { hidden.push(key); },
    client: {
      markRead: async () => conversation(0),
      cachedDm: () => known ? { conversation: conversation(1) } : undefined,
      read: async () => ({ conversation: conversation(1), items: [], next: null }),
      list: async (box: string) => ({ items: box === "inbox" ? listed : [], next: null }),
    },
  });
  await hideDmWith("friend", deps(true, []));
  await hideDmWith("friend", deps(false, [conversation(0)]));
  await hideDmWith("friend", deps(false, []));
  assert.deepEqual(hidden, ["dm:dm", "dm:dm"]);
});

test("what a blocked person wrote after the list was last read goes too, and so does the row with an unsent message", async () => {
  const readReceipts = createReadReceiptStore(memoryStorage(), "one");
  const now = conversation(2);
  now.lastMessage = { ...now.lastMessage!, id: "m9", sentAt: "2026-12-24T00:00:09Z" };
  let prefs: ChatPreferenceMap = {}, reachable = true;
  const rows = (dm: DmConversation, unsentAt?: string) => mergeMixedInboxRows([],
    applyPendingReadToDms([dm], new Map(readReceipts.peek().map(item => [item.conversationId, item]))), prefs, undefined, () => unsentAt).length;
  const deps = {
    readReceipts,
    hide: async (key: string, patch: ChatPreferenceMap[string]) => { prefs = patchChatPreferences(prefs, key, patch); },
    client: {
      markRead: async () => { throw new TypeError("offline"); },
      cachedDm: () => ({ conversation: conversation(0) }),
      read: async () => { if (!reachable) throw new TypeError("offline"); return { conversation: now, items: [], next: null }; },
      list: async () => ({ items: [], next: null }),
    },
  };
  await hideDmWith("friend", deps);
  assert.equal(rows(now), 0);
  assert.equal(rows(now, "2026-12-24T01:00:00Z"), 0);
  prefs = {};
  reachable = false;
  await hideDmWith("friend", deps);
  assert.equal(rows(conversation(0)), 0);
});

test("a blocked Companion takes the conversation with its person along: the server says which, over every page", async () => {
  const named = (id: string, blockedByMe?: boolean) => ({ ...conversation(0), id, blockedByMe });
  const hidden: string[] = [], next = { at: "2026-12-24T00:00:00Z", id: "b" };
  await hideBlockedDms({
    readReceipts: createReadReceiptStore(memoryStorage(), "one"),
    hide: async key => { hidden.push(key); },
    client: { markRead: async () => conversation(0),
      list: async (_box, cursor) => cursor ? { items: [named("c", true)], next } : { items: [named("a", true), named("b")], next } },
  });
  assert.deepEqual(hidden, ["dm:a", "dm:c"]);
});

test("a message still under way that the server has already is shown once, by its row", () => {
  const mine = (body: string, second: number, more = {}) => ({ id: body, body, mine: true, sentAt: new Date(Date.UTC(2026, 11, 24, 0, 0, second)).toISOString(), ...more }) as DmMessage;
  const row = { ...queued("one", 30), state: "sending" as const };
  const left = (messages: DmMessage[], rows = [row]) => withoutUnderWay(messages, rows).map(message => message.id);
  assert.deepEqual(left([mine("one", 31), mine("two", 31)]), ["two"]);
  assert.deepEqual(left([mine("one", 31, { mine: false })]), ["one"], "the other person said the same");
  assert.deepEqual(left([mine("one", -3600)]), ["one"], "said before, an hour ago");
  assert.deepEqual(left([mine("one", 31)], [{ ...row, state: "failed" as never }]), ["one"], "nothing is on its way");
});

test("a server from 0.11.0 on hears about muted chats and private conversations by their ids, at most 200", () => {
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const prefs: ChatPreferenceMap = { [id(1)]: { muted: true }, [`dm:${id(2)}`]: { muted: true }, [id(3)]: { pinned: true }, support: { muted: true } };
  assert.deepEqual([mutedChats(prefs, "0.11.0"), mutedChats({}, "1.0.0")], [[id(1), id(2)], []]);
  assert.deepEqual([mutedChats(prefs, "0.10.9"), mutedChats(prefs, undefined), mutedChats(undefined, "0.11.0")], [undefined, undefined, undefined]);
  assert.equal(mutedChats(Object.fromEntries(Array.from({ length: 250 }, (_, n) => [id(n), { muted: true }])), "0.11.0")?.length, 200);
});
