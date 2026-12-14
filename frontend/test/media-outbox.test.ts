import test from "node:test";
import assert from "node:assert/strict";
import { createChatDraftStore } from "../src/chat/draftStore.ts";
import type { ChatClient } from "../src/chat/client.ts";
import type { ChatMessage, ChatSendResult, ChatVoiceInput } from "../../contracts/chat.ts";

const bytes = async () => new ArrayBuffer(8);
const result = {} as ChatSendResult;
const voice = { kind: "voice" as const, key: "record", input: {} as ChatVoiceInput };
function photo() {
  return { kind: "message" as const, body: "A", text: "A", key: "photo", mentions: [], sentAt: "",
    images: [1, 2].map(i => ({ previewUri: String(i), contentType: "image/jpeg",
      input: { path: "chat/00000000-0000-0000-0000-00000000000" + i + ".jpg", width: 1, height: 1 } })) };
}

test("leaving chat retains images and retries the same envelope once without reupload or losing draft B", async () => {
  const store = createChatDraftStore();
  const queue = store.mediaOutbox;
  const keys: string[] = [];
  let uploads = 0;
  const client = { imageStorage: { upload: async () => { uploads++; } },
    sendMessage: async (_id: string, _body: string, _mentions: string[], key: string) => {
      keys.push(key);
      if (keys.length === 1) throw Error();
      return result;
    } } as unknown as ChatClient;
  const a = queue.send("c", photo(), client, bytes, String);
  store.write("draft", { text: "B", mentions: [] });
  await assert.rejects(a);
  assert.equal(store.outbox.status("c"), "发送失败");
  let receipts = 0;
  store.outbox.onSent(() => receipts++);
  const retry = queue.retry("c", "photo");
  assert.equal(queue.retry("c", "photo"), retry);
  await retry;
  assert.deepEqual(keys, ["photo", "photo"]);
  assert.equal(uploads, 2);
  assert.equal(receipts, 1);
  assert.equal(store.read("draft").text, "B");
  assert.equal(store.outbox.hasUnsent(), false);
});

test("lost image responses reconcile only a complete ordered owner receipt", async () => {
  const queue = createChatDraftStore().mediaOutbox;
  const request = photo();
  const client = { imageStorage: { upload: async () => {} }, sendMessage: async () => { throw Error(); } } as unknown as ChatClient;
  await assert.rejects(queue.send("c", request, client, bytes, String));
  const row = { companionId: null, status: "SENT", images: request.images.map(i => i.input) } as ChatMessage;
  queue.reconcile("c", [{ ...row, companionId: "other" }, { ...row, images: row.images?.slice(1) },
    { ...row, images: row.images?.slice().reverse() }]);
  assert.ok(queue.read("c"));
  queue.reconcile("c", [row]);
  assert.equal(queue.read("c"), undefined);
});

test("logout before transport and late voice receipts cannot affect another session", async () => {
  const store = createChatDraftStore();
  let attempts = 0, receipts = 0;
  store.outbox.onSent(() => receipts++);
  const client = { sendVoice: async () => { attempts++; return result; } } as unknown as ChatClient;
  const send = () => store.mediaOutbox.send("c", voice, client, bytes, String);
  const canceled = send();
  store.outbox.clearAll();
  await assert.rejects(canceled);
  const late = send();
  await Promise.resolve();
  store.outbox.clearAll();
  await late;
  assert.equal(attempts, 1);
  assert.equal(receipts, 0);
});

test("a quote withdrawn during upload prevents dispatch", async () => {
  let revoked = false, sent = false;
  const client = { imageStorage: { upload: async () => { revoked = true; }, remove: async () => {} },
    isMessageRecalled: () => revoked, sendMessage: async () => { sent = true; } } as unknown as ChatClient;
  const queue = createChatDraftStore().mediaOutbox;
  await assert.rejects(queue.send("c", { ...photo(), replyId: "old" }, client, bytes, String));
  assert.equal(sent, false);
  assert.equal(queue.read("c")?.retryable, false);
  queue.clear("c");
});

test("a visible sticker transfers its preview once, a detached one releases it", async () => {
  const queue = createChatDraftStore().mediaOutbox;
  let releases = 0;
  let claimed = 0;
  const request = photo();
  const image = { ...request.images[0], revokePreview: () => { releases++; } };
  const sticker = { ...request, kind: "favorite" as const, images: [image] };
  const client = { imageStorage: { upload: async () => {} }, sendMessage: async () => ({
    message: { status: "SENT", images: [image.input] },
  }) } as unknown as ChatClient;
  const stop = queue.onFavoritePreview("c", () => { claimed++; });
  await queue.send("c", sticker, client, bytes, String);
  assert.equal(releases, 0);
  stop();
  await queue.send("c", { ...sticker, key: "another" }, client, bytes, String);
  assert.equal(claimed, 1);
  assert.equal(releases, 1);
});

test("voice transport retries use the same key, permanent failures cannot be retried", async () => {
  const queue = createChatDraftStore().mediaOutbox;
  const keys: string[] = [];
  const client = { sendVoice: async (_id: string, _input: ChatVoiceInput, key: string) => {
    keys.push(key);
    throw { code: keys.length === 1 ? "OFFLINE" : "VOICE_NOT_UNDERSTOOD" };
  } } as unknown as ChatClient;
  await assert.rejects(queue.send("c", voice, client, bytes, String));
  await assert.rejects(queue.retry("c", voice.key));
  assert.equal(queue.read("c")?.retryable, false);
  await assert.rejects(queue.retry("c", voice.key));
  assert.deepEqual(keys, [voice.key, voice.key]);
});

test("offline photo and two favorites fail independently, one retry never clears the other two", async () => {
  const store = createChatDraftStore();
  const queue = store.mediaOutbox;
  const keys: string[] = [];
  let offline = true;
  const client = {
    imageStorage: { upload: async () => { if (offline) throw Error("offline"); }, remove: async () => {} },
    sendMessage: async (_id: string, _body: string, _mentions: string[], key: string) => {
      keys.push(key);
      return result;
    },
  } as unknown as ChatClient;
  const sticker = (key: string) => {
    const source = photo();
    const image = source.images[0];
    image.input.path = image.input.path.replace("1.jpg", key + ".jpg");
    return { ...source, kind: "favorite" as const, key, images: [image] };
  };
  await assert.rejects(queue.send("chat", photo(), client, bytes, String));
  await Promise.all(["3", "4"].map(key => assert.rejects(queue.send("chat", sticker(key), client, bytes, String))));
  assert.deepEqual(queue.list("chat").map(row => row.state), ["failed", "failed", "failed"]);
  offline = false;
  const retry = queue.retry("chat", "3");
  assert.equal(queue.retry("chat", "3"), retry);
  await retry;
  assert.deepEqual(keys, ["3"]);
  assert.deepEqual(queue.list("chat").map(row => row.request.key), ["4", "photo"]);
  queue.clear("chat", "photo");
  assert.equal(store.outbox.status("chat"), "发送失败");
  await queue.retry("chat", "4");
  assert.deepEqual(keys, ["3", "4"]);
  assert.equal(store.outbox.hasUnsent(), false);
});
