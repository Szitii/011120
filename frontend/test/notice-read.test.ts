import assert from "node:assert/strict";
import { test } from "node:test";
import type { CommunityNotification } from "../../contracts/community.ts";
import { RealApiAdapter } from "../src/adapters/real-api.ts";
import { CommunityRequestScope } from "../src/community/request-scope.ts";
import { communityNoticeLabel, communityNoticeTarget, readLoadedNotices } from "../src/messages/notice-read.ts";

const createdAt = "2026-11-28T10:00:00.123100Z";
const readAt = "2026-11-28T10:01:00.000Z";
const notice = (id: string) => ({ id, createdAt, readAt: null as string | null });
const viewer = { kind: "COMPANION", id: "ai" } as const;

for (const source of ["community", "Life"] as const) {
  test(`${source}: the action reads only the loaded pages and refreshes the badge`, async t => {
    for (const loadedPages of [1, 2]) {
      await t.test(`${loadedPages} loaded page(s) of 20 notifications`, async t => {
        const first = Array.from({ length: 20 }, (_, index) => notice(`first-${index}`));
        const second = Array.from({ length: 20 }, (_, index) => notice(`second-${index}`));
        const rows = [...first, ...second];
        const firstCursor = { beforeCreatedAt: createdAt, beforeId: first[19].id };
        const base = source === "community" ? "/v0/community/notifications" : "/v0/life-event-inbox";
        const writes: string[] = [];
        const badgeReads: number[] = [];
        let pageReads = 0;
        t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
          const url = new URL(input);
          if (url.pathname === "/v0/badges") {
            const unread = rows.filter(item => !item.readAt).length;
            badgeReads.push(unread);
            return Response.json({ ownerInbox: source === "Life" ? unread : 0,
              community: source === "community" ? [{ actorId: viewer.id, unread }] : [] });
          }
          if (source === "community") {
            assert.equal(url.searchParams.get("actorKind"), viewer.kind);
            assert.equal(url.searchParams.get("actorId"), viewer.id);
          }
          if (init.method === "GET") {
            assert.equal(url.pathname, base);
            pageReads++;
            const cursor = url.searchParams.get(source === "community" ? "cursor" : "beforeId");
            if (cursor === null) {
              return Response.json({ items: first, nextCursor: source === "community" ? firstCursor.beforeId : firstCursor });
            }
            assert.equal(cursor, firstCursor.beforeId);
            if (source === "Life") assert.equal(url.searchParams.get("beforeCreatedAt"), firstCursor.beforeCreatedAt);
            return Response.json({ items: second, nextCursor: null });
          }
          assert.equal(init.method, "PUT");
          const row = rows.find(item => url.pathname === `${base}/${item.id}/read`);
          assert.ok(row, `only a single-notification endpoint may be used: ${url.pathname}`);
          assert.equal(init.body, undefined);
          assert.equal(row.readAt, null);
          writes.push(row.id);
          row.readAt = readAt;
          return Response.json(source === "community" ? { read: true } : row);
        });

        const api = new RealApiAdapter({ baseUrl: "https://notices.test", bearerToken: "fixture" });
        const loadPage = () => source === "community" ? api.community.notifications(viewer)
          : api.lifeEventInbox();
        const loadSecond = () => source === "community" ? api.community.notifications(viewer, firstCursor.beforeId)
          : api.lifeEventInbox(firstCursor);
        const firstPage = await loadPage();
        const lastPage = loadedPages === 2 ? await loadSecond() : firstPage;
        let visibleItems: { id: string; readAt?: string | null }[] =
          loadedPages === 2 ? [...firstPage.items, ...lastPage.items] : firstPage.items;
        const result = await readLoadedNotices(visibleItems, async item => {
          if (source === "community") {
            await api.community.readNotification(viewer, item.id, `key-${item.id}`);
            return { ...item, readAt };
          }
          const updated = await api.acknowledgeLifeEvent(item.id);
          return { ...item, readAt: updated.readAt };
        }, () => true, next => {
          assert.equal(visibleItems.find(item => item.id === next.id)?.readAt ?? null, null);
          visibleItems = visibleItems.map(item => item.id === next.id ? next : item);
        });
        assert.deepEqual(result, { succeeded: loadedPages * 20, failed: 0 });
        assert.equal(pageReads, loadedPages);
        assert.deepEqual(writes, visibleItems.map(item => item.id));
        assert.ok(visibleItems.every(item => item.readAt === readAt));
        assert.ok(first.every(item => item.readAt === readAt));
        assert.ok(second.every(item => item.readAt === (loadedPages === 2 ? readAt : null)));
        const badges = await api.chat.badges!();
        const expectedUnread = loadedPages === 2 ? 0 : 20;
        assert.equal(source === "community" ? badges.community?.[0]?.unread : badges.ownerInbox, expectedUnread);
        assert.deepEqual(badgeReads, [expectedUnread]);
        if (loadedPages === 1) {
          assert.deepEqual(firstPage.nextCursor, source === "community" ? firstCursor.beforeId : firstCursor);
          assert.ok((await loadSecond()).items.every(item => !item.readAt));
        } else {
          assert.equal(lastPage.nextCursor, null);
        }
      });
    }
  });
}

test("continues after failures, refreshes the badge, and retries only the remaining three", async t => {
  let items = Array.from({ length: 20 }, (_, index) => notice(String(index)));
  const failingIds = ["2", "6", "11"];
  const attempts: string[] = [];
  const serverRead = new Set<string>();
  let badgeUnavailable = true;
  t.mock.method(globalThis, "fetch", async (input: string) => {
    assert.equal(new URL(input).pathname, "/v0/badges");
    if (badgeUnavailable) throw new Error("offline");
    return Response.json({ ownerInbox: 20 - serverRead.size });
  });
  const api = new RealApiAdapter({ baseUrl: "https://notices.test", bearerToken: "fixture" });
  const apply = (next: ReturnType<typeof notice>) => {
    items = items.map(item => item.id === next.id ? next : item);
  };
  const result = await readLoadedNotices(items, async item => {
    if (item.id === "1") assert.equal(items[0].readAt, readAt);
    if (failingIds.includes(item.id)) throw new Error("offline");
    serverRead.add(item.id);
    return { ...item, readAt };
  }, () => true, apply);
  assert.deepEqual(result, { succeeded: 17, failed: 3 });
  await assert.rejects(api.chat.badges!());
  assert.deepEqual(items.filter(item => !item.readAt).map(item => item.id), failingIds);
  badgeUnavailable = false;
  assert.equal((await api.chat.badges!()).ownerInbox, 3);

  const retry = await readLoadedNotices(items, async item => {
    attempts.push(item.id);
    serverRead.add(item.id);
    return { ...item, readAt };
  }, () => true, apply);
  assert.deepEqual(retry, { succeeded: 3, failed: 0 });
  assert.deepEqual(attempts, failingIds);
  assert.ok(items.every(item => item.readAt === readAt));
  assert.equal((await api.chat.badges!()).ownerInbox, 0);
});

test("keeps all notifications retryable when every request fails", async () => {
  const items = [notice("first"), notice("second")];
  const result = await readLoadedNotices(items, async () => { throw new Error("offline"); },
    () => true, () => assert.fail("a failed request must not update the list"));
  assert.deepEqual(result, { succeeded: 0, failed: 2 });
  assert.ok(items.every(item => !item.readAt));
});

test("preserves unseen notifications regardless of their timestamp", async () => {
  const displayed = notice("displayed");
  const sameMillisecond = { ...notice("unseen"), createdAt: "2026-11-28T10:00:00.123900Z" };
  const older = { ...notice("older"), createdAt: "2026-11-28T09:59:00Z" };
  const loaded = [displayed];
  const writes: string[] = [];
  await readLoadedNotices(loaded, async item => {
    // Simulate arrivals during the request. The click snapshot has already been taken.
    loaded.push(sameMillisecond, older);
    writes.push(item.id);
    return { ...item, readAt };
  }, () => true, () => {});
  assert.deepEqual(writes, [displayed.id]);
});

test("ignores late item responses after Companion or Owner switches, sign-out, and A → B → A", async () => {
  for (const nextIdentities of [["other-companion"], ["other-owner"], [], ["B", "A"]]) {
    let mounted = true;
    const badgeRequests = new CommunityRequestScope();
    const refreshOldBadges = badgeRequests.begin();
    const writes: string[] = [];
    let finish!: (item: ReturnType<typeof notice>) => void;
    const reply = new Promise<ReturnType<typeof notice>>(resolve => { finish = resolve; });
    const items = [notice("first-A"), notice("second-A")];
    const pending = readLoadedNotices(items, item => { writes.push(item.id); return reply; },
      () => mounted, () => assert.fail("a late response must not write into either list"));
    mounted = false;
    badgeRequests.invalidate();
    const currentLists = nextIdentities.map(id => [notice(id)]);
    finish({ ...items[0], readAt });
    assert.deepEqual(await pending, { succeeded: 1, failed: 0 });
    assert.equal(refreshOldBadges(), false);
    assert.deepEqual(writes, [items[0].id]);
    assert.ok(currentLists.every(list => list.every(item => !item.readAt)));
  }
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
