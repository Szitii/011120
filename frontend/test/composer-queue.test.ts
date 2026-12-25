import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatMessage, ChatSendResult, ChatVoiceInput } from "../../contracts/chat.ts";
import type { ChatClient } from "../src/chat/client.ts";
import { createDraftText } from "../src/chat/draft-text.ts";
import { createChatDraftStore } from "../src/chat/draftStore.ts";
import { fetchWithConnectionStatus, isConnectionError } from "../src/state/connection-status.ts";
import { RequestTimeoutError, UnreachableError } from "../src/state/request-deadline.ts";

const flush = () => new Promise<void>(resolve => setImmediate(resolve));
const voice: ChatVoiceInput = { audio: "UklGRg==", durationMs: 1000, mime: "audio/mp4" };
const text = (key: string) => ({ key, body: key, text: key, mentions: [] });
const refuse = async () => { throw Object.assign(new Error("CONTENT_NOT_ALLOWED"), { code: "CONTENT_NOT_ALLOWED" }); };

test("a voice message that never gets an answer holds back neither text nor other attachments", async () => {
  const store = createChatDraftStore();
  const sent: string[] = [];
  const client = {
    sendVoice: () => new Promise<never>(() => {}),
    imageStorage: { upload: async () => {}, remove: async () => {}, read: async () => new Blob() },
    sendMessage: async (_id: string, body: string) => { sent.push(body); return { message: { id: "m", status: "SENT" } } as unknown as ChatSendResult; },
  } as unknown as ChatClient;
  void store.mediaOutbox.send("chat", { kind: "voice", key: "stuck", input: voice }, client, async () => new ArrayBuffer(1), String);
  store.outbox.enqueue("chat", text("hello"), async item => client.sendMessage("chat", item.body), String);
  await store.mediaOutbox.send("chat", { kind: "message", key: "photo", body: "photo", text: "photo", mentions: [], images: [], sentAt: "2026-12-23T00:00:00Z" },
    client, async () => new ArrayBuffer(1), String);
  await flush();
  assert.deepEqual(sent.sort(), ["hello", "photo"]);
  assert.equal(store.outbox.read("chat").length, 0);
  assert.deepEqual(store.mediaOutbox.list("chat").map(row => [row.request.key, row.state]), [["stuck", "sending"]]);
});

test("words the content rules refuse are marked, so the screen can put them back in the box", async () => {
  const store = createChatDraftStore();
  const send = (item: { key: string }) => item.key === "refused" ? refuse() : Promise.reject(new Error("busy"));
  const describe = (error: unknown) => (error as Error).message === "busy" ? "busy" : "why";
  for (const key of ["refused", "busy"]) store.outbox.enqueue("chat", text(key), send, describe);
  for (let i = 0; i < 5; i++) await flush();
  assert.deepEqual(store.outbox.read("chat").map(row => row.state === "failed" && [row.key, row.reason, row.refused]),
    [["refused", "why", true], ["busy", "busy", undefined]]);
  const client = { sendVoice: refuse } as unknown as ChatClient;
  await assert.rejects(store.mediaOutbox.send("chat", { kind: "voice", key: "voice", input: voice }, client, async () => new ArrayBuffer(1), () => "why"));
  assert.equal(store.mediaOutbox.read("chat")?.retryable, false);
});

test("the composer's words tell listeners only about real changes", () => {
  const draft = createDraftText("早");
  let calls = 0;
  const stop = draft.subscribe(() => { calls++; });
  draft.set("早");
  assert.equal(calls, 0);
  draft.set("早安");
  assert.deepEqual([calls, draft.get()], [1, "早安"]);
  stop();
  draft.set("");
  assert.deepEqual([calls, draft.get()], [1, ""]);
});

/** A server that keeps every message under its key, as chat_send does, and loses its first `lost` answers. */
function forgetfulServer(lost: number, broken: () => Error = () => new TypeError("Failed to fetch")) {
  const kept = new Map<string, ChatMessage>();
  let asked = 0;
  return { kept, asked: () => asked, send: async ({ key, body }: { key: string; body: string }) => {
    const message = kept.get(key) ?? { id: `m${kept.size + 1}`, companionId: null, body, status: "SENT", sentAt: new Date().toISOString() } as ChatMessage;
    kept.set(key, message);
    if (asked++ < lost) throw broken();
    return { message, typing: [], replying: false } as ChatSendResult;
  } };
}
const settle = async () => { for (let i = 0; i < 5; i++) await flush(); };

test("a lost answer is asked for again under the same key, and no failed copy stays", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { outbox } = createChatDraftStore();
  const server = forgetfulServer(1);
  const receipts: string[] = [];
  outbox.onSent((_id, result) => receipts.push(result.message.id));
  outbox.enqueue("chat", text("我今天有点难过"), server.send, String);
  await settle();
  assert.deepEqual(outbox.read("chat").map(row => row.state), ["sending"]);
  t.mock.timers.tick(2_000);
  await settle();
  assert.deepEqual([outbox.read("chat").length, server.kept.size, receipts], [0, 1, ["m1"]]);
});

test("still no answer: marked as failed, and gone again once the message turns up in the chat", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { outbox } = createChatDraftStore();
  const server = forgetfulServer(3);
  outbox.enqueue("chat", text("在吗"), server.send, String);
  for (let i = 0; i < 2; i++) { await settle(); t.mock.timers.tick(2_000); }
  await settle();
  assert.deepEqual(outbox.read("chat").map(row => row.state), ["failed"]);
  const arrived = server.kept.get("在吗")!;
  const others = [{ ...arrived, id: "old", sentAt: "2026-01-01T00:00:00Z" }, { ...arrived, id: "theirs", companionId: "c" }, { ...arrived, id: "else", body: "在" }];
  outbox.reconcile("chat", others);
  assert.equal(outbox.read("chat").length, 1, "the same words said long ago, or by somebody else, are another message");
  outbox.reconcile("chat", [...others, arrived]);
  assert.equal(outbox.read("chat").length, 0);
});

test("asking again ends, in whatever order the connection breaks and times out", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { outbox } = createChatDraftStore();
  let asked = 0;
  outbox.enqueue("chat", text("在吗"), async () => { throw ++asked === 3 ? new RequestTimeoutError() : new TypeError("Failed to fetch"); }, String);
  for (let i = 0; i < 10; i++) { await settle(); t.mock.timers.tick(2_000); }
  assert.deepEqual([asked, outbox.read("chat").map(row => row.state)], [3, ["failed"]]);
});

test("a chat that is deleted while a lost answer is waited for: its message is not sent again", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { outbox } = createChatDraftStore();
  let asked = 0;
  outbox.enqueue("chat", text("在吗"), async () => { asked++; throw new TypeError("Failed to fetch"); }, String);
  await settle();
  outbox.clear("chat");
  t.mock.timers.tick(2_000);
  await settle();
  assert.deepEqual([asked, outbox.read("chat").length], [1, 0]);
});

test("the app was closed before the answer came: what the server has is not shown a second time as failed", async () => {
  const kept = new Map<string, string>();
  const storage = {
    getItem: async (key: string) => kept.get(key) ?? null, getAllKeys: async () => [...kept.keys()],
    setItem: async (key: string, value: string) => { kept.set(key, value); }, removeItem: async (key: string) => { kept.delete(key); },
  };
  const never = () => new Promise<never>(() => {}), bytes = async () => new ArrayBuffer(1);
  const client = { sendVoice: never, sendMessage: never, imageStorage: { upload: async () => {} } } as unknown as ChatClient;
  const path = "chat/00000000-0000-4000-8000-000000000001.jpg";
  const image = { previewUri: "file:///photo.jpg", contentType: "image/jpeg" as const, input: { path } };
  const before = createChatDraftStore({ ownerId: "owner", storage });
  for (const key of ["在吗", "没发到"]) before.outbox.enqueue(`chat-${key}`, text(key), never, String);
  before.outbox.enqueue("chat-lost", text("早"), async () => { throw new RequestTimeoutError(); }, String);
  void before.mediaOutbox.send("chat-voice", { kind: "voice", key: "voice", input: { ...voice, durationMs: 4_321 } }, client, bytes, String);
  void before.mediaOutbox.send("chat-photo", { kind: "message", key: "photo", body: "", text: "", mentions: [], images: [image], sentAt: new Date().toISOString() }, client, bytes, String);
  await new Promise(resolve => setTimeout(resolve, 20));

  const after = createChatDraftStore({ ownerId: "owner", storage });
  await after.restoreOutbox(client, bytes, String);
  const arrived = (body: string, more: Partial<ChatMessage> = {}) => [{ id: `id-${body}`, companionId: null, body, status: "SENT", sentAt: new Date().toISOString(), ...more } as ChatMessage];
  const chats = ["chat-在吗", "chat-没发到", "chat-lost", "chat-voice", "chat-photo"];
  const failed = () => chats.filter(id => after.outbox.status(id) === "发送失败");
  assert.deepEqual(failed(), chats);
  after.outbox.reconcile("chat-在吗", arrived("在吗"));
  after.outbox.reconcile("chat-没发到", arrived("别的话"));
  after.outbox.reconcile("chat-lost", arrived("早"));
  after.mediaOutbox.reconcile("chat-voice", arrived("听到的话", { audio: { durationMs: 4_321 } as ChatMessage["audio"] }));
  after.mediaOutbox.reconcile("chat-photo", arrived("", { images: [{ path, width: null, height: null, seen: null }] }));
  assert.deepEqual(failed(), ["chat-没发到"]);
});

test("the same words sent twice: the one that arrived does not hide the one that did not", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { outbox } = createChatDraftStore();
  const said = (key: string) => ({ key, body: "嗯", text: "嗯", mentions: [] });
  const first = forgetfulServer(0), offline = async () => { throw new RequestTimeoutError(); };
  outbox.enqueue("chat", said("a"), first.send, String);
  await settle();
  let asked = 0;
  outbox.enqueue("chat", said("b"), () => { asked++; return offline(); }, String);
  await settle();
  assert.equal(asked, 2, "after a time-out it is asked once more, at once");
  outbox.reconcile("chat", [...first.kept.values()]);
  assert.deepEqual(outbox.read("chat").map(row => [row.key, row.state]), [["b", "failed"]]);
});

test("a refusal is final: nothing is asked again or taken for sent", async () => {
  const { outbox } = createChatDraftStore();
  let asked = 0;
  outbox.enqueue("chat", text("你好"), async () => { asked++; throw Object.assign(new Error("limit"), { status: 409 }); }, String);
  await settle();
  outbox.reconcile("chat", [{ id: "m", companionId: null, body: "你好", status: "SENT", sentAt: new Date().toISOString() } as ChatMessage]);
  assert.deepEqual([asked, outbox.read("chat").map(row => row.state)], [1, ["failed"]]);
});

test("a voice message without an answer is never sent again by itself; found in the chat by its length, it is done", async () => {
  const { mediaOutbox } = createChatDraftStore();
  let asked = 0;
  const client = { sendVoice: async () => { asked++; throw new TypeError("Failed to fetch"); } } as unknown as ChatClient;
  const record = (key: string, durationMs: number) => assert.rejects(mediaOutbox.send("chat", { kind: "voice", key, input: { ...voice, durationMs } }, client, async () => new ArrayBuffer(1), String));
  await record("short", 4_321);
  await record("longest", 60_000);
  const heard = (id: string, durationMs: number) => ({ id, companionId: null, status: "SENT", body: "听到的话", audio: { durationMs }, sentAt: new Date().toISOString() } as ChatMessage);
  mediaOutbox.reconcile("chat", [heard("m1", 4_320), heard("m2", 60_000)]);
  assert.equal(mediaOutbox.list("chat").length, 2);
  mediaOutbox.reconcile("chat", [heard("m3", 4_321)]);
  assert.deepEqual(mediaOutbox.list("chat").map(row => row.request.key), ["longest"]);
  assert.equal(asked, 2);
});

test("two recordings of the same length: the one that arrived is not taken for the one that did not", async () => {
  const { mediaOutbox } = createChatDraftStore();
  const arrived = { id: "m1", companionId: null, status: "SENT", body: "听到的话", audio: { durationMs: 4_321 }, sentAt: new Date().toISOString() } as ChatMessage;
  let lost = false;
  const client = { sendVoice: async () => { if (lost) throw new TypeError("Failed to fetch"); return { message: arrived, typing: [], replying: false }; } } as unknown as ChatClient;
  const record = (key: string) => mediaOutbox.send("chat", { kind: "voice", key, input: { ...voice, durationMs: 4_321 } }, client, async () => new ArrayBuffer(1), String);
  await record("first");
  lost = true;
  await assert.rejects(record("second"));
  mediaOutbox.reconcile("chat", [arrived]);
  assert.deepEqual(mediaOutbox.list("chat").map(row => row.request.key), ["second"]);
});

test("a phone's fetch has its own error class; a broken connection is known by where it broke", async t => {
  class FetchError extends Error {}
  t.mock.method(globalThis, "fetch", async () => { throw new FetchError("fetch failed: the network connection was lost."); });
  const failure = await fetchWithConnectionStatus("https://example.invalid", {}).catch((error: unknown) => error);
  assert.ok(failure instanceof UnreachableError);
  assert.ok(failure.cause instanceof FetchError);
  assert.equal(isConnectionError(failure), true);
  assert.equal(isConnectionError(new Error("reply unavailable")), false);
});
