import assert from "node:assert/strict";
import { test } from "node:test";
import { RealApiAdapter } from "../src/adapters/real-api.ts";
import { createChatClient } from "../src/chat/client.ts";
import { chatImageMime, discardChatImages, MAX_CHAT_IMAGE_BYTES, stageChatImages, type ChatImageDraft } from "../src/chat/chat-images.ts";

const first = "chat/00000000-0000-4000-8000-000000000001.jpg";
const second = "chat/00000000-0000-4000-8000-000000000002.jpg";
const draft = (path: string): ChatImageDraft => ({ input: { path }, previewUri: path, contentType: "image/jpeg" });

test("sends image-only messages with stable idempotency, preserving image order and text-only compatibility", async () => {
  const calls: unknown[][] = [];
  const client = createChatClient(async <T>(...args: unknown[]) => { calls.push(args); return {} as T; });
  const images = [{ path: first, width: 100, height: 50 }, { path: second }];
  await client.sendMessage("chat-a", "", [], "same-key", images);
  await client.sendMessage("chat-a", "", [], "same-key", images);
  await client.sendMessage("chat-a", "caption", ["ai"], "caption-key", images);
  await client.sendMessage("chat-a", "text", [], "text-key");
  assert.deepEqual(calls, [
    ["POST", "/v0/chats/chat-a/messages", { images }, "same-key"],
    ["POST", "/v0/chats/chat-a/messages", { images }, "same-key"],
    ["POST", "/v0/chats/chat-a/messages", { body: "caption", mentions: ["ai"], images }, "caption-key"],
    ["POST", "/v0/chats/chat-a/messages", { body: "text" }, "text-key"],
  ]);
});

test("retries a partial upload without reuploading successes, and cleans only attempted paths", async () => {
  const calls: string[] = [];
  let failSecond = true;
  const storage = {
    async upload(path: string) {
      calls.push(`upload ${path}`);
      if (path === second && failSecond) throw new Error("offline");
    },
    async remove(path: string) { calls.push(`remove ${path}`); },
    async read() { return new Blob(); },
  };
  const photos = [draft(first), draft(second)];
  const bytes = async () => new ArrayBuffer(1);
  await assert.rejects(stageChatImages(storage, photos, bytes, () => true), /offline/);
  failSecond = false;
  assert.deepEqual(await stageChatImages(storage, photos, bytes, () => true), photos.map(photo => photo.input));
  assert.deepEqual(calls, [`upload ${first}`, `upload ${second}`, `remove ${second}`, `upload ${second}`]);
  await discardChatImages(storage, [...photos, draft("never staged")]);
  assert.deepEqual(calls.slice(4), [`remove ${first}`, `remove ${second}`]);
  await assert.rejects(stageChatImages(storage, [draft(first)], async () => new ArrayBuffer(MAX_CHAT_IMAGE_BYTES + 1), () => true), /Invalid/);
  await assert.rejects(stageChatImages(storage, Array.from({ length: 5 }, () => draft(first)), bytes, () => true), /Too many/);
  await assert.rejects(stageChatImages(storage, [draft(first)], bytes, () => false), /changed/);
  assert.equal(chatImageMime("https://example.test/photo.jpg"), undefined);
});

test("chat storage is authenticated and scoped to each account, and never uses public URLs", async t => {
  function adapter(token: string, controller = new AbortController()) {
    return new RealApiAdapter({
      baseUrl: "https://api.test", supabaseUrl: "https://storage.test", publishableKey: "fixture",
      session: { signal: controller.signal, getToken: async () => token, refreshToken: async () => token, rejectToken: () => {} },
    }).chat.imageStorage!;
  }
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    const token = new Headers(init.headers).get("Authorization");
    calls.push(`${init.method} ${path} ${token}`);
    if (init.method === "DELETE") assert.deepEqual(JSON.parse(String(init.body)), { prefixes: [first] });
    if (init.method === "GET") {
      assert.equal(init.cache, "no-store");
      if (token !== "Bearer owner-a") return Response.json({ error: "Not found" }, { status: 404 });
      return new Response(new Uint8Array([1]), { headers: { "Content-Type": "image/jpeg" } });
    }
    return Response.json([]);
  });
  const owner = adapter("owner-a");
  const signal = new AbortController().signal;
  await owner.upload(first, new ArrayBuffer(1), "image/jpeg");
  assert.equal((await owner.read(first, signal)).size, 1);
  await assert.rejects(adapter("owner-b").read(first, signal), /Not found/);
  await assert.rejects(owner.read("avatar/other.jpg", signal), /Invalid/);
  await owner.remove(first);
  assert.deepEqual(calls, [
    `POST /storage/v1/object/media/${first} Bearer owner-a`,
    `GET /storage/v1/object/authenticated/media/${first} Bearer owner-a`,
    `GET /storage/v1/object/authenticated/media/${first} Bearer owner-b`,
    "DELETE /storage/v1/object/media Bearer owner-a",
  ]);
});
