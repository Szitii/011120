import { chatPhotoFrame } from "../src/chat/photoLayout.ts";
import assert from "node:assert/strict";
import test from "node:test";
import type { DmClient } from "../src/dms/client.ts";
import type { ChatClient } from "../src/chat/client.ts";
import { withLocalDms, withLocalMessages } from "../src/chat/localMessages.ts";
import { photoCache } from "../src/chat/photoCache.ts";
import { captureFileUri, captureSize } from "../src/chat/captureSize.ts";
import { copyAlbumFile } from "../src/album/mediaCopy.ts";

test("a photo shared by the timeline and preview loads once, including a remount", async () => {
  let reads = 0;
  const cache = photoCache(async path => { reads++; return "file:///" + path; }, 2);
  const first = cache.load("a");
  assert.equal(cache.load("a"), first);
  await first;
  assert.equal(cache.peek("a"), "file:///a");
  assert.equal(await cache.load("a"), "file:///a");
  cache.remember("b", "local-upload");
  assert.equal(await cache.load("b"), "local-upload");
  assert.equal(reads, 1);
  cache.remember("c", "third");
  assert.equal(cache.peek("a"), undefined);
});

test("a failed photo can retry but a late completion cannot cross logout", async () => {
  const scope = new AbortController();
  let reads = 0;
  const cache = photoCache(async () => {
    if (!reads++) throw new TypeError("offline");
    return "photo";
  }, 4, scope.signal);
  await assert.rejects(cache.load("a"));
  assert.equal(await cache.load("a"), "photo");
  const late = cache.load("b");
  scope.abort();
  await assert.rejects(late);
  assert.equal(cache.peek("a"), undefined);
  assert.equal(cache.peek("b"), undefined);
});

test("long screenshot respects device scale, aspect ratio and native texture budgets", () => {
  for (const ios of [true, false]) {
    for (const height of [350, 2300, 5200, 7600]) {
      const size = captureSize(360, height, 3, ios)!;
      const pixels = ios ? 3 : 1;
      assert.ok(size.width * size.height * pixels ** 2 <= 4000000);
      assert.ok(size.height * pixels <= 7680);
      assert.ok(Math.abs(size.width / size.height - 360 / height) < 0.003);
    }
  }
  assert.equal(captureSize(360, 16000, 3, true), undefined);
  assert.equal(captureSize(0, 100, 3, true), undefined);
  assert.equal(captureFileUri("/tmp/file.png"), "file:///tmp/file.png");
  assert.equal(captureFileUri("file:///tmp/file.png"), "file:///tmp/file.png");
});

test("album does not commit, retry or release while a native copy is pending", async () => {
  let release!: () => void;
  const trace: string[] = [];
  const target = { exists: true, size: 0, delete() { trace.push("remove"); } };
  const saving = copyAlbumFile(target, async () => {
    await new Promise<void>(ok => { release = ok; });
    target.size = 42;
  }, async () => { trace.push("fallback"); }, 42).then(() => trace.push("commit")).finally(() => trace.push("release"));
  await Promise.resolve();
  assert.deepEqual(trace, []);
  release();
  await saving;
  assert.deepEqual(trace, ["commit", "release"]);
});

test("partial copy is cleared before fallback, truncated files cannot commit", async () => {
  const file = { exists: true, size: 1, delete() { this.exists = false; } };
  await assert.rejects(copyAlbumFile(file, async () => { throw Error("disk full"); }, async () => {
    assert.equal(file.exists, false);
    file.exists = true;
    file.size = 3;
  }, 20));
});

const storage = () => {
  const data = new Map<string, string>();
  return { getItem: async (key: string) => data.get(key) ?? null,
    setItem: async (key: string, value: string) => { data.set(key, value); } };
};
const head = { id: "msg", body: "hello", sentAt: "2026-12-01T00:00:00Z" };

test("DM has sender and first content synchronously from inbox, retains history offline and drops it on denial", async () => {
  const conversation = { id: "dm", state: "OPEN", other: { id: "other", displayName: "乙" }, lastMessage: head, canSend: true };
  let failure: unknown;
  const remote = { list: async () => ({ items: [conversation] }), read: async () => {
    if (failure) throw failure;
    return { conversation, items: [head, { ...head, id: "older" }], next: null };
  } } as unknown as DmClient;
  const client = withLocalDms(remote, "owner", storage());
  await client.list("inbox");
  assert.equal(client.cachedDm("dm")?.conversation.other.displayName, "乙");
  assert.equal(client.cachedDm(undefined, "other")?.items[0].body, "hello");
  await client.read("dm");
  failure = new TypeError("offline");
  await assert.rejects(client.read("dm"));
  assert.equal(client.cachedDm("dm")?.items.length, 2);
  assert.equal((await client.restoreDm("dm"))?.conversation.canSend, false);
  await client.deleteLocalMessages("dm", ["msg"]);
  assert.deepEqual(client.cachedDm("dm")?.items.map(row => row.id), ["older"]);
  failure = { status: 403 };
  await assert.rejects(client.read("dm"));
  assert.equal(client.cachedDm("dm"), undefined);
  assert.equal(await client.restoreDm("dm"), undefined);
});

test("companion header and last visible row are available before opening, including offline entry by companion", async () => {
  const chat = { id: "c", direct: true, members: [{ companionId: "peer" }], lastMessage: head };
  const remote = { listChats: async () => ({ items: [chat] }) } as unknown as ChatClient;
  const local = withLocalMessages(remote, "owner", storage());
  await local.listChats();
  assert.equal(local.summary(undefined, "peer")?.lastMessage?.id, "msg");
  await local.deleteLocalMessages("c", ["msg"]);
  assert.equal(local.summary("c")?.lastMessage, null);
});

test("each chat photo fits its own native ratio regardless of batch position or count", () => {
  for (const [width, height] of [[1600, 900], [900, 1600], [1600, 180], [180, 1600], [512, 512]]) {
    const frame = chatPhotoFrame(width, height);
    assert.equal(frame.aspectRatio, width / height);
    assert.ok(frame.width <= 196 && frame.width / frame.aspectRatio <= 272);
  }
  assert.equal(chatPhotoFrame(null, null).aspectRatio, 1);
  assert.equal(chatPhotoFrame(0, 100).aspectRatio, 1);
});
