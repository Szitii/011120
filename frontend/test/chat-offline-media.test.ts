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

test("a blocked DM cannot return through pending inbox, detail or send responses", async () => {
  const conversation = { id: "blocked", other: { id: "peer" }, lastMessage: head };
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  const remote = {
    list: async () => { await wait; return { items: [conversation, { ...conversation, id: "other" }] }; },
    read: async () => { await wait; return { conversation, items: [head], next: null }; },
    send: async () => { await wait; return { conversation, message: head }; },
  } as unknown as DmClient;
  const local = withLocalDms(remote, "owner", storage());
  const inbox = local.list("inbox");
  const read = local.read("blocked");
  const send = local.send("blocked", { body: "test" }, "key");
  await local.forgetDm("blocked");
  release();
  await assert.rejects(read);
  await send;
  assert.deepEqual((await inbox).items.map(item => item.id), ["other"]);
  assert.equal(local.cachedDm("blocked"), undefined);
  assert.equal(await local.restoreDm("blocked"), undefined);
  await local.read("blocked");
  assert.equal(local.cachedDm("blocked")?.items[0].id, head.id);
});

test("inbox-only recall scrubs offline text and images before reopening after restart", async () => {
  const store = storage();
  const original = { ...head, status: "SENT", images: [{ path: "photo" }] };
  const chat = { id: "c", members: [], typing: [], lastMessage: original };
  const remote = {
    getChat: async () => ({ chat, items: [original], nextCursor: null }),
    listChats: async () => ({ items: [{ ...chat, lastMessage: { ...original, status: "RECALLED" } }] }),
  } as unknown as ChatClient;
  const local = withLocalMessages(remote, "owner", store);
  await local.getChat("c");
  assert.equal((await local.restoreChat("c"))?.items[0].body, head.body);
  const cold = withLocalMessages({ ...remote, isMessageRecalled: id => id === head.id }, "owner", store);
  await cold.listChats();
  assert.equal((await cold.restoreChat("c"))?.items[0].body, null);
  const restored = await withLocalMessages(remote, "owner", store).restoreChat("c");
  assert.equal(restored?.items[0].status, "RECALLED");
  assert.deepEqual(restored?.items[0].images, []);
});

test("私信只合并同账号同分箱同页的在途请求，失败和屏蔽后重新读取", async () => {
  let calls = 0;
  let fail = true;
  const remote = { list: async () => {
    calls++;
    if (fail) throw Error("offline");
    return { items: [], next: null };
  } } as unknown as DmClient;
  const local = withLocalDms(remote, "owner", storage());
  await Promise.all([assert.rejects(local.list("inbox")), assert.rejects(local.list("inbox"))]);
  assert.equal(calls, 1);
  fail = false;
  const cursor = { at: "later", id: "2" };
  await Promise.all([local.list("inbox"), local.list("requests"), local.list("inbox", cursor),
    local.list("inbox", { ...cursor }), withLocalDms(remote, "other", storage()).list("inbox")]);
  assert.equal(calls, 5);
  const old = local.list("inbox");
  await Promise.all([old, local.forgetDm("removed"), local.list("inbox")]);
  assert.equal(calls, 7);
});

test("收件箱断网保留快照，明确失权只清当前渠道，旧回包不能回填", async () => {
  const store = storage();
  const conversation = { id: "dm", other: { id: "peer" }, lastMessage: head };
  let failure: unknown;
  let wait: Promise<void> | undefined;
  const remote = {
    list: async () => {
      if (failure) throw failure;
      return { items: [conversation], next: null };
    },
    read: async () => { await wait; return { conversation, items: [head], next: null }; },
  } as unknown as DmClient;
  const chat = { id: "room", members: [], typing: [] };
  const other = withLocalMessages({ getChat: async () => ({ chat, items: [head] }) } as unknown as ChatClient, "owner", store);
  const dm = withLocalDms(remote, "owner", store);
  await other.getChat(chat.id);
  await dm.read("dm");
  for (failure of [new TypeError("offline"), { status: 500 }, { status: 404 }]) {
    await assert.rejects(dm.list("inbox"));
    assert.equal((await dm.restoreDm("dm"))?.items[0].body, head.body);
  }
  let release!: () => void;
  wait = new Promise<void>(resolve => { release = resolve; });
  const late = dm.read("dm");
  failure = { status: 403 };
  await assert.rejects(dm.list("inbox"));
  release();
  await assert.rejects(late);
  assert.equal(dm.cachedDm("dm"), undefined);
  assert.equal(await withLocalDms(remote, "owner", store).restoreDm("dm"), undefined);
  assert.equal((await other.restoreChat(chat.id))?.items[0].id, head.id);
  await dm.read("dm");
  assert.ok(dm.cachedDm("dm"));
});

test("家机列表拒绝访问后清除摘要和未预热磁盘页，恢复权限可重新加载", async () => {
  const store = storage();
  const chat = { id: "room", members: [], typing: [], lastMessage: head };
  let denied = false;
  const remote = {
    listChats: async () => { if (denied) throw { status: 401 }; return { items: [chat] }; },
    getChat: async () => ({ chat, items: [head] }),
  } as unknown as ChatClient;
  const client = withLocalMessages(remote, "owner", store);
  await client.getChat(chat.id);
  assert.ok(await client.restoreChat(chat.id));
  const cold = withLocalMessages(remote, "owner", { ...store, removeItem: async () => { throw Error("remove failed"); } });
  await cold.listChats();
  assert.ok(cold.summary(chat.id));
  denied = true;
  await assert.rejects(cold.listChats());
  assert.equal(cold.summary(chat.id), undefined);
  assert.equal(await withLocalMessages(remote, "owner", store).restoreChat(chat.id), undefined);
  denied = false;
  await cold.getChat(chat.id);
  assert.ok(await cold.restoreChat(chat.id));
});

test("私信首屏复用同账号同分箱的顺序，分页和本地删除不会带回旧预览", async () => {
  const conversation = { id: "dm", other: { id: "peer" }, lastMessage: head };
  const next = { at: head.sentAt, id: "dm" };
  let calls = 0;
  let denied = false;
  const remote = { list: async (box: string, cursor?: unknown) => {
    calls++;
    if (denied) throw { status: 403 };
    if (box === "requests" || cursor) return { items: [], next: null };
    return { items: [conversation], next };
  } } as unknown as DmClient;
  const session = new AbortController();
  const dm = withLocalDms(remote, "owner", storage(), session.signal);
  assert.equal(dm.cachedList("inbox"), undefined);
  await dm.list("inbox");
  await dm.list("inbox", next);
  await dm.list("requests");
  assert.deepEqual(dm.cachedList("inbox"), { items: [conversation], next });
  assert.deepEqual(dm.cachedList("requests"), { items: [], next: null });
  assert.equal(withLocalDms(remote, "other", storage()).cachedList("inbox"), undefined);
  assert.equal(calls, 3);
  await dm.deleteLocalMessages("dm", [head.id]);
  assert.equal(dm.cachedList("inbox")?.items[0].lastMessage, null);
  await dm.forgetDm("dm");
  assert.deepEqual(dm.cachedList("inbox")?.items, []);
  denied = true;
  await assert.rejects(dm.list("requests"));
  assert.equal(dm.cachedList("inbox"), undefined);
  denied = false;
  await dm.list("inbox");
  session.abort();
  assert.equal(dm.cachedList("inbox"), undefined);
});

test("私信已读成功后，同一末条的迟到列表不能恢复未读，也不会清掉新消息", async () => {
  const conversation = { id: "dm", other: { id: "peer" }, lastMessage: head, unread: 3 };
  const newer = { ...conversation, lastMessage: { ...head, id: "new" }, unread: 1 };
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  let page = { items: [conversation], next: null };
  const client = withLocalDms({
    list: async () => { const current = page; await wait; return current; },
    markRead: async () => ({ ...conversation, unread: 0 }),
  } as unknown as DmClient, "owner", storage());
  let receipts = 0;
  const unsubscribe = client.subscribeRead(() => receipts++);
  const stale = client.list("inbox");
  await client.markRead("dm", head.id);
  assert.equal(receipts, 1);
  release();
  assert.equal((await stale).items[0].unread, 0);
  assert.equal(client.cachedList("inbox")?.items[0].unread, 0);

  page = { items: [newer], next: null };
  assert.equal((await client.list("inbox")).items[0].unread, 1);
  unsubscribe();
  await client.markRead("dm", head.id);
  assert.equal(client.cachedList("inbox")?.items[0].unread, 1);
  assert.equal(receipts, 1);
});

test("私信已读回包乱序与退出账号不会发布旧的已读位置", async () => {
  const conversation = { id: "dm", other: { id: "peer" }, lastMessage: head, unread: 2 };
  const session = new AbortController();
  const replies: Array<(value: typeof conversation) => void> = [];
  const client = withLocalDms({
    list: async () => ({ items: [conversation], next: null }),
    markRead: () => new Promise(resolve => { replies.push(resolve); }),
  } as unknown as DmClient, "owner", storage(), session.signal);
  await client.list("inbox");
  let receipts = 0;
  client.subscribeRead(() => receipts++);
  const earlier = client.markRead("dm", "older");
  const latest = client.markRead("dm", head.id);
  replies[1]({ ...conversation, unread: 0 });
  await latest;
  replies[0]({ ...conversation, unread: 1 });
  await earlier;
  assert.equal(client.cachedList("inbox")?.items[0].unread, 0);
  assert.equal(receipts, 1);
  const pending = client.markRead("dm", head.id);
  session.abort();
  replies[2]({ ...conversation, unread: 0 });
  await pending;
  assert.equal(receipts, 1);
  assert.equal(client.cachedList("inbox"), undefined);
});

test("家机聊天已读回执更新快照，旧列表和详情不能恢复同一末条的未读数", async () => {
  const chat = { id: "c", members: [], typing: [], lastMessage: head, unreadCount: 3, readUpTo: "older" };
  const accepted = { ...chat, unreadCount: 0, readUpTo: head.id };
  let listItem = chat;
  let wait = Promise.resolve();
  const client = withLocalMessages({
    listChats: async () => { const current = listItem; await wait; return { items: [current] }; },
    getChat: async () => { await wait; return { chat, items: [head], nextCursor: null }; },
    markRead: async () => accepted,
  } as unknown as ChatClient, "owner", storage());
  await client.getChat(chat.id);
  await client.listChats();
  let release!: () => void;
  wait = new Promise<void>(resolve => { release = resolve; });
  const oldList = client.listChats();
  const oldDetail = client.getChat(chat.id);
  await client.markRead!(chat.id, head.id);
  assert.equal(client.summary(chat.id)?.unreadCount, 0);
  release();
  assert.equal((await oldList).items[0].unreadCount, 0);
  assert.equal((await oldDetail).chat.readUpTo, head.id);
  assert.equal((await client.restoreChat(chat.id))?.chat.unreadCount, 0);

  listItem = { ...chat, lastMessage: { ...head, id: "new" }, unreadCount: 1 };
  await client.listChats();
  await client.markRead!(chat.id, head.id);
  assert.equal(client.summary(chat.id)?.unreadCount, 1);
});
