import assert from "node:assert/strict";
import { test } from "node:test";
import type { CommunityNotification } from "../../contracts/community.ts";
import { RealApiAdapter } from "../src/adapters/real-api.ts";
import { CommunityRequestScope } from "../src/community/request-scope.ts";
import { communityNoticeLabel, communityNoticeTarget, readAllNotices, type NoticeReadSource } from "../src/messages/notice-read.ts";

const viewer = { kind: "COMPANION", id: "ai" } as const;
const notice = (source: NoticeReadSource, createdAt: string) => ({ source, createdAt });

test("everything up to the newest notice on the page is read with one request for each source", async t => {
  const requests: { path: string; actor: string | null; body: unknown }[] = [];
  t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    const url = new URL(input);
    assert.equal(init.method, "PUT");
    requests.push({ path: url.pathname, actor: url.searchParams.get("actorId"), body: JSON.parse(String(init.body)) });
    return Response.json({ read: 200 });
  });
  const api = new RealApiAdapter({ baseUrl: "https://notices.test", bearerToken: "fixture" });
  // The server compares its own strings: they go back as they came, microseconds included.
  const newest = { community: "2026-11-28T10:00:00.123100+00:00", ownerInbox: "2026-11-28T09:00:00.5+00:00" };
  const items = [...Array.from({ length: 200 }, (_, index) => notice("community", new Date(Date.parse(newest.community) - index * 1000 - 1).toISOString())),
    notice("community", newest.community), notice("ownerInbox", newest.ownerInbox), notice("ownerInbox", "2026-11-27T09:00:00Z")];
  const { read, failed } = await readAllNotices(items, {
    community: before => api.community.readNotifications(viewer, before), ownerInbox: before => api.readLifeEventInbox(before) });
  assert.deepEqual(requests, [
    { path: "/v0/community/notifications/read", actor: "ai", body: { before: newest.community } },
    { path: "/v0/life-event-inbox/read", actor: null, body: { before: newest.ownerInbox } },
  ]);
  assert.deepEqual([Object.fromEntries(read), failed], [newest, false]);
});

test("a source that does not answer stays unread and can be asked again, the other one is read", async () => {
  const items = [notice("community", "2026-11-28T10:00:00Z"), notice("ownerInbox", "2026-11-28T09:00:00Z")];
  const offline = async () => { throw new Error("offline"); };
  const half = await readAllNotices(items, { community: offline, ownerInbox: async () => ({ read: 1 }) });
  assert.deepEqual([[...half.read.keys()], half.failed], [["ownerInbox"], true]);
  const none = await readAllNotices(items, { community: offline, ownerInbox: offline });
  assert.deepEqual([none.read.size, none.failed], [0, true]);
});

test("a source with nothing on the page, or that this identity does not have, is not asked", async () => {
  const asked: string[] = [];
  const result = await readAllNotices([notice("community", "2026-11-28T10:00:00Z"), notice("ownerInbox", "2026-11-28T10:00:00Z")],
    { community: async before => { asked.push(before); } });
  assert.deepEqual([asked, result.failed], [["2026-11-28T10:00:00Z"], false]);
  assert.equal((await readAllNotices([], { community: async () => assert.fail("nothing to read") })).read.size, 0);
});

test("badge responses arriving out of order or after sign-out are discarded", async () => {
  const requests = new CommunityRequestScope();
  let oldResponse!: (value: number) => void;
  const old = new Promise<number>(resolve => { oldResponse = resolve; });
  const acceptOld = requests.begin();
  const rendered: number[] = [];
  const pending = old.then(count => { if (acceptOld()) rendered.push(count); });
  requests.invalidate();
  const acceptLatest = requests.begin();
  if (acceptLatest()) rendered.push(2);
  oldResponse(8);
  await pending;
  requests.invalidate();
  assert.equal(acceptLatest(), false);
  assert.deepEqual(rendered, [2]);
});

test("keeps single community, Life and chat read endpoints separate", async t => {
  const requests: { path: string; actor: string | null; kind: string | null; body: unknown }[] = [];
  t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    const url = new URL(input);
    assert.equal(init.method, "PUT");
    assert.equal(new Headers(init.headers).get("Authorization"), "Bearer fixture");
    requests.push({ path: url.pathname, actor: url.searchParams.get("actorId"), kind: url.searchParams.get("actorKind"),
      body: init.body ? JSON.parse(String(init.body)) : undefined });
    return Response.json({ read: 2 });
  });
  const api = new RealApiAdapter({ baseUrl: "https://notices.test", bearerToken: "fixture" });
  const owner = { kind: "OWNER", id: "owner" } as const;
  const companion = { kind: "COMPANION", id: "ai" } as const;
  await api.community.readNotification(owner, "owner-notice", "owner-key");
  await api.community.readNotification(companion, "notice", "key");
  await api.acknowledgeLifeEvent("event");
  await api.chat.markRead!("chat", "message");
  assert.deepEqual(requests, [
    { path: "/v0/community/notifications/owner-notice/read", actor: "owner", kind: "OWNER", body: undefined },
    { path: "/v0/community/notifications/notice/read", actor: "ai", kind: "COMPANION", body: undefined },
    { path: "/v0/life-event-inbox/event/read", actor: null, kind: null, body: undefined },
    { path: "/v0/chats/chat/read", actor: null, kind: null, body: { messageId: "message" } },
  ]);
});

test("keeps community notification destinations and fallback labels", () => {
  const notice = { kind: "FOLLOW", actor: { id: "actor" }, postId: null, commentId: null } as CommunityNotification;
  assert.deepEqual(communityNoticeTarget(notice), { type: "profile", id: "actor" });
  for (const kind of ["COMMENT", "MENTION", "LIKE"] as const) {
    const linked = { ...notice, kind, postId: "post", commentId: "comment" };
    assert.deepEqual(communityNoticeTarget(linked), { type: "detail", id: "post", commentId: "comment" });
    assert.notEqual(communityNoticeLabel(linked), communityNoticeLabel({ ...notice, kind: "FUTURE" } as unknown as CommunityNotification));
  }
  assert.equal(communityNoticeLabel({ ...notice, kind: "FUTURE" } as unknown as CommunityNotification), "给你发来一条社区通知");
});
