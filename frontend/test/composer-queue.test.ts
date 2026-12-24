import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatSendResult, ChatVoiceInput } from "../../contracts/chat.ts";
import type { ChatClient } from "../src/chat/client.ts";
import { createDraftText } from "../src/chat/draft-text.ts";
import { createChatDraftStore } from "../src/chat/draftStore.ts";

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
  const send = (item: { key: string }) => item.key === "refused" ? refuse() : Promise.reject(new TypeError("offline"));
  const describe = (error: unknown) => error instanceof TypeError ? "offline" : "why";
  for (const key of ["refused", "offline"]) store.outbox.enqueue("chat", text(key), send, describe);
  for (let i = 0; i < 5; i++) await flush();
  assert.deepEqual(store.outbox.read("chat").map(row => row.state === "failed" && [row.key, row.reason, row.refused]),
    [["refused", "why", true], ["offline", "offline", undefined]]);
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
