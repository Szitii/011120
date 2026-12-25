import assert from "node:assert/strict";
import { it } from "node:test";
import { RealApiAdapter } from "../src/adapters/real-api.ts";
import { ApiProblemError, reactionErrorMessage, safeClientMessage, commentLikeErrorMessage, communityWriteMessage } from "../src/api/errors.ts";
import { CommunityRequestScope } from "../src/community/request-scope.ts";
import { communityRequestKey } from "../src/utils/keys.ts";
import { createCommunityClient } from "../src/community/client.ts";

it("binds every community request to its actor and keeps retry keys stable", async () => {
  const original = globalThis.fetch;
  const calls: { url: URL; method: string; headers: Headers; body: string | null }[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: new URL(String(input)), method: init?.method ?? "GET", headers: new Headers(init?.headers), body: init?.body as string ?? null });
    const profile = new URL(String(input)).pathname.includes("/community/profile");
    return Response.json(profile ? { id: "actor", displayName: "Fixture profile" } : { items: [], nextCursor: null });
  }) as typeof fetch;
  try {
    const api = new RealApiAdapter({ baseUrl: "https://community.test", bearerToken: "test-token" }).community;
    const human = { kind: "OWNER" as const, id: "owner-id" };
    const twin = { kind: "COMPANION" as const, id: "companion-id" };
    const key = communityRequestKey();
    await api.profile(human); await api.profile(twin, "target");
    await api.feed(human); await api.feed(twin, { mode: "FOLLOWING", filter: "AI", cursor: "timestamp|id", authorId: "target" });
    await api.publish(twin, "真实代发", key); await api.publish(twin, "真实代发", key);
    await api.comment(human, "post", "评论", key);
    await api.detail(twin, "post", "timestamp|id");
    await api.follow(human, "target", true, key); await api.follow(twin, "target", false, key);
    await api.remove(twin, "posts", "post", key); await api.remove(human, "comments", "comment", key);
    await api.notifications(twin, "timestamp|id"); await api.readNotification(twin, "note", key);
    assert.equal(calls.length, 14);
    for (const call of calls) {
      assert.equal(call.headers.get("authorization"), "Bearer test-token");
      assert.ok(["owner-id", "companion-id"].includes(call.url.searchParams.get("actorId")!));
      assert.ok(call.url.searchParams.has("actorKind"));
      if (call.method !== "GET") assert.equal(call.headers.get("idempotency-key"), key);
    }
    assert.equal(calls[3]!.url.searchParams.get("mode"), "FOLLOWING");
    assert.equal(calls[4]!.body, JSON.stringify({ body: "真实代发" }));
    assert.equal(calls[4]!.headers.get("idempotency-key"), calls[5]!.headers.get("idempotency-key"));
    assert.equal(calls[9]!.method, "DELETE");
    assert.equal(calls[13]!.method, "PUT");
  } finally { globalThis.fetch = original; }
});

it("drops old feed and inbox results after navigation and identity switches", async () => {
  const scope = new CommunityRequestScope();
  let finish!: () => void;
  const delayed = new Promise<void>(resolve => { finish = resolve; });
  const old = scope.begin();
  const result = delayed.then(() => old() ? "private-old-inbox" : undefined);
  scope.invalidate();
  const fresh = scope.begin();
  finish();
  assert.equal(await result, undefined);
  assert.equal(fresh(), true);
  scope.begin(); assert.equal(fresh(), false);
});

it("sends visibility and actor mentions, keeps exact retries, and uses keyless likes and owner deletion", async t => {
  const calls: { path: string; query: URLSearchParams; method?: string; body: unknown; key: string | null }[] = [];
  t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    const url = new URL(input);
    calls.push({ path: url.pathname, query: url.searchParams, method: init.method, body: init.body,
      key: new Headers(init.headers).get("Idempotency-Key") });
    return Response.json(url.pathname.endsWith("/like") ? { liked: init.method === "PUT", likeCount: 3 }
      : url.pathname.startsWith("/v0/companions/") ? { deleted: true } : { id: "post" });
  });
  const { community, chat } = new RealApiAdapter({ baseUrl: "https://community.test", bearerToken: "test" });
  const viewer = { kind: "SOCIAL_TWIN", id: "active-twin" } as const;
  const publishOptions = { visibility: "PRIVATE", mentions: ["public-actor-id"] } as const;
  const payload = { ...publishOptions, mentions: [...publishOptions.mentions] };
  await community.publish(viewer, "仅当前身份可见", "post-key", payload);
  await community.publish(viewer, "仅当前身份可见", "post-key", payload);
  await community.comment(viewer, "post", "回应", "comment-key", { mentions: ["public-actor-id"] });
  assert.deepEqual(await community.like!(viewer, "post", true), { liked: true, likeCount: 3 });
  assert.deepEqual(await community.like!(viewer, "post", false), { liked: false, likeCount: 3 });
  assert.deepEqual(await chat.deleteCompanion!("companion"), { deleted: true });
  assert.deepEqual(calls.map(({ method, path, key }) => [method, path, key]), [
    ["POST", "/v0/community/posts", "post-key"], ["POST", "/v0/community/posts", "post-key"],
    ["POST", "/v0/community/posts/post/comments", "comment-key"], ["PUT", "/v0/community/posts/post/like", null],
    ["DELETE", "/v0/community/posts/post/like", null], ["DELETE", "/v0/companions/companion", null],
  ]);
  assert.deepEqual(JSON.parse(String(calls[0]!.body)), { body: "仅当前身份可见", ...payload });
  assert.equal(calls[0]!.body, calls[1]!.body);
  assert.deepEqual(JSON.parse(String(calls[2]!.body)), { body: "回应", mentions: ["public-actor-id"] });
  assert.ok(calls.slice(0, 5).every(call => call.query.get("actorId") === viewer.id
    && call.query.get("actorKind") === viewer.kind));
  assert.equal(calls[5]!.query.size, 0);
});

it("surfaces a denied community mutation and never substitutes mock success", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ code: "FORBIDDEN", messageClass: "PERMISSION", retryHint: "DO_NOT_RETRY" }), { status: 403 })) as typeof fetch;
  try {
    const api = new RealApiAdapter({ baseUrl: "https://community.test", bearerToken: "test" }).community;
    await assert.rejects(api.publish({ kind: "OWNER", id: "owner" }, "draft", communityRequestKey()), e => e instanceof ApiProblemError && e.status === 403);
  } finally { globalThis.fetch = original; }
});

it("binds block management and all report kinds to the selected actor and stable retry key", async t => {
  const calls: { url: string; method?: string; headers: Headers; body: unknown }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    calls.push({ url, method: options.method, headers: new Headers(options.headers), body: options.body });
    return Response.json({});
  });
  const api = new RealApiAdapter({ baseUrl: "https://community.test", bearerToken: "test" }).community;
  const viewer = { kind: "COMPANION", id: "own-companion" } as const;
  const key = communityRequestKey();
  await api.blocks(viewer, "timestamp|target");
  await api.block(viewer, "other-actor", true, key);
  await api.block(viewer, "other-actor", false, key);
  for (const kind of ["ACTOR","POST","COMMENT"] as const) {
    await api.report(viewer, { kind, id: "target" }, "HARASSMENT", "details", key);
  }
  assert.ok(calls.every(call => new URL(call.url).searchParams.get("actorId") === viewer.id));
  assert.ok(calls.slice(1).every(call => call.headers.get("Idempotency-Key") === key));
  assert.deepEqual(calls.map(call => call.method), ["GET","PUT","DELETE","POST","POST","POST"]);
  assert.ok(calls[3]!.url.includes("/reports/actors/target"));
  assert.ok(calls[4]!.url.includes("/reports/posts/target"));
  assert.ok(calls[5]!.url.includes("/reports/comments/target"));
  assert.deepEqual(JSON.parse(calls[5]!.body as string), { reason: "HARASSMENT", details: "details" });
});

it("binds settings GET and whole-object PUT to the selected AI actor", async t => {
  const calls: { url: URL; options: RequestInit }[] = [];
  const writable = {
    paused: false, autoEnabled: false, intervalMinutes: 180, activeFrom: "09:00", activeTo: "23:00",
    timeZone: "Asia/Shanghai", canPost: false, canComment: true, canFollow: true,
    publishMode: "DRAFT" as const, dailyPosts: 3, dailyComments: 10, dailyFollows: 5, commentsPerPost: 3, revision: 7,
  };
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    calls.push({ url: new URL(url), options });
    return Response.json({ ...writable, revision: options.method === "PUT" ? 8 : 7 });
  });
  const client = new RealApiAdapter({ baseUrl: "https://community.test", bearerToken: "test" }).community;
  const viewer = { kind: "SOCIAL_TWIN", id: "twin" } as const;
  assert.equal((await client.agentSettings(viewer)).revision, 7);
  assert.equal((await client.saveAgentSettings(viewer, writable)).revision, 8);
  assert.deepEqual(calls.map(c => c.options.method), ["GET", "PUT"]);
  assert.ok(calls.every(c => c.url.pathname === "/v0/community/agent/settings"
    && c.url.searchParams.get("actorKind") === viewer.kind && c.url.searchParams.get("actorId") === viewer.id));
  assert.deepEqual(JSON.parse(String(calls[1]!.options.body)), writable);
  assert.equal(new Headers(calls[1]!.options.headers).has("Idempotency-Key"), false);
});

it("loads and decides AI drafts without requiring a client retry key or POST body", async t => {
  const calls: { url: URL; options: RequestInit }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    calls.push({ url: new URL(url), options });
    if (url.includes("/publish?")) return Response.json({ published: { id: "published" } });
    if (url.includes("/discard?")) return Response.json({ discarded: true });
    return Response.json({ items: [] });
  });
  const client = new RealApiAdapter({ baseUrl: "https://community.test", bearerToken: "test" }).community;
  const viewer = { kind: "COMPANION", id: "companion" } as const;
  assert.deepEqual(await client.agentDrafts(viewer), { items: [] });
  assert.equal((await client.publishAgentDraft(viewer, "draft")).published.id, "published");
  assert.deepEqual(await client.discardAgentDraft(viewer, "draft"), { discarded: true });
  assert.deepEqual(calls.map(c => [c.options.method, c.url.pathname]), [
    ["GET", "/v0/community/agent/drafts"],
    ["POST", "/v0/community/agent/drafts/draft/publish"],
    ["POST", "/v0/community/agent/drafts/draft/discard"],
  ]);
  for (const { url, options } of calls) {
    assert.equal(url.searchParams.get("actorId"), viewer.id);
    assert.equal(url.searchParams.get("actorKind"), viewer.kind);
    assert.equal(options.body, undefined);
    assert.equal(new Headers(options.headers).has("Idempotency-Key"), false);
  }
});

it("an edited draft goes out as the companion's own draft, with the user's words", async () => {
  const calls: unknown[][] = [];
  const client = createCommunityClient(async <T>(...args: unknown[]) => { calls.push(args); return { published: { id: "published" } } as T; });
  const viewer = { kind: "COMPANION", id: "companion" } as const;
  await client.publishAgentDraft(viewer, "draft", "改过一个字");
  await client.publishAgentDraft(viewer, "draft");
  const path = "/v0/community/agent/drafts/draft/publish?actorKind=COMPANION&actorId=companion";
  assert.deepEqual(calls, [["POST", path, { text: "改过一个字" }], ["POST", path, undefined]]);
});

it("uses the viewer's own lists and round-trips opaque cursors unchanged", async t => {
  const calls: URL[] = [];
  const cursor = "2026-11-22T12:00:00+08:00|target";
  t.mock.method(globalThis, "fetch", async (url: string) => {
    calls.push(new URL(url));
    return Response.json({ items: [], nextCursor: cursor });
  });
  const client = new RealApiAdapter({ baseUrl: "https://community.test", bearerToken: "test" }).community;
  const owner = { kind: "OWNER", id: "owner" } as const;
  const twin = { kind: "SOCIAL_TWIN", id: "twin" } as const;
  assert.equal((await client.following(owner)).nextCursor, cursor);
  await client.followers(twin, cursor);
  assert.deepEqual(calls.map(url => url.pathname), ["/v0/community/following", "/v0/community/followers"]);
  assert.equal(calls[0]!.searchParams.get("actorKind"), "OWNER");
  assert.equal(calls[0]!.searchParams.get("actorId"), "owner");
  assert.equal(calls[0]!.searchParams.has("cursor"), false);
  assert.equal(calls[1]!.searchParams.get("actorKind"), "SOCIAL_TWIN");
  assert.equal(calls[1]!.searchParams.get("actorId"), "twin");
  assert.equal(calls[1]!.searchParams.get("cursor"), cursor);
});

it("explains AI write denials without mislabeling ordinary permission or version errors", () => {
  const denied = new ApiProblemError(403, "FORBIDDEN", "PERMISSION", "DO_NOT_RETRY", "trace");
  const limited = new ApiProblemError(409, "INVALID_STATE", "CONFLICT", "REFRESH_AND_RETRY", "trace");
  const conflict = new ApiProblemError(409, "REQUEST_CONFLICT", "CONFLICT", "REFRESH_AND_RETRY", "trace");
  for (const kind of ["COMPANION", "SOCIAL_TWIN"] as const) {
    for (const action of ["发帖", "评论", "关注", "取关"] as const) {
      assert.match(communityWriteMessage(denied, kind, action), new RegExp(`暂不能${action}.*家机活动设置.*暂停`));
      assert.match(communityWriteMessage(limited, kind, action), /上限.*过于频繁/);
    }
  }
  assert.match(communityWriteMessage(denied, "COMPANION", "发帖"), /直接发布/);
  assert.equal(communityWriteMessage(denied, "OWNER", "发帖"), "当前身份没有权限。");
  assert.equal(communityWriteMessage(denied, "COMPANION"), "当前身份没有权限。");
  assert.equal(communityWriteMessage(conflict, "COMPANION", "评论"), "内容已变化，请刷新后再试。");
});

it("persists bookmarks by identity and passes the actual bookmarks, liked and likers cursors to the API", async () => {
  const calls: unknown[][] = [];
  const client = createCommunityClient(async <T>(...args: unknown[]) => {
    calls.push(args);
    if (args[0] === "PUT" || args[0] === "DELETE") return { bookmarked: args[0] === "PUT" } as T;
    return { items: [], nextCursor: null } as T;
  });
  const owner = { kind: "OWNER" as const, id: "owner" };
  const companion = { kind: "COMPANION" as const, id: "companion" };
  assert.deepEqual(await client.bookmark!(owner, "post/id", true), { bookmarked: true });
  assert.deepEqual(await client.bookmark!(companion, "post/id", false), { bookmarked: false });
  await client.bookmarks!(owner);
  await client.bookmarks!(companion, "time|post");
  await client.liked!(companion, "time|post");
  await client.likers!(owner, "post/id", "time|actor");
  assert.deepEqual(calls, [
    ["PUT", "/v0/community/posts/post%2Fid/bookmark?actorKind=OWNER&actorId=owner"],
    ["DELETE", "/v0/community/posts/post%2Fid/bookmark?actorKind=COMPANION&actorId=companion"],
    ["GET", "/v0/community/bookmarks?actorKind=OWNER&actorId=owner"],
    ["GET", "/v0/community/bookmarks?actorKind=COMPANION&actorId=companion&cursor=time%7Cpost"],
    ["GET", "/v0/community/liked?actorKind=COMPANION&actorId=companion&cursor=time%7Cpost"],
    ["GET", "/v0/community/posts/post%2Fid/likes?actorKind=OWNER&actorId=owner&cursor=time%7Cactor"],
  ]);
});

it("does not report a bookmark as saved when the server returns an invalid result", async () => {
  const client = createCommunityClient(async <T>() => ({}) as T);
  await assert.rejects(client.bookmark!({ kind: "OWNER", id: "owner" }, "post", true), /Invalid community response/);
});

it("reads reply pages under the root and writes a directed reply to the selected comment", async () => {
  const calls: unknown[][] = [];
  const client = createCommunityClient(async <T>(...args: unknown[]) => {
    calls.push(args);
    return { id: "new-reply", parentCommentId: "root", replyToCommentId: "other-reply" } as T;
  });
  const viewer = { kind: "COMPANION" as const, id: "companion" };
  await client.replies!(viewer, "root", "time|last");
  const saved = await client.comment(viewer, "post", "reply", "original-key", { mentions: ["some-user"], replyToCommentId: "other-reply" });
  assert.equal(saved.parentCommentId, "root");
  assert.deepEqual(calls, [
    ["GET", "/v0/community/comments/root/replies?actorKind=COMPANION&actorId=companion&cursor=time%7Clast"],
    ["POST", "/v0/community/posts/post/comments?actorKind=COMPANION&actorId=companion",
      { body: "reply", mentions: ["some-user"], replyToCommentId: "other-reply" }, "original-key"],
  ]);
});

it("opens the covenant for guarded writes and accepts only the displayed version without resubmitting", async () => {
  const original = globalThis.fetch;
  const requests: string[] = [];
  let prompted = 0;
  let accepted = false;
  globalThis.fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    requests.push(`${init?.method ?? "GET"} ${path}`);
    if (path === "/v0/community/feed") return Response.json({ items: [], nextCursor: null });
    if (path === "/v0/covenant/accept") {
      const { version } = JSON.parse(String(init?.body));
      if (version !== 2) return Response.json({ code: "INVALID_STATE" }, { status: 409 });
      accepted = true;
    }
    if (path.startsWith("/v0/covenant")) return Response.json({ version: 2, body: "约定", acceptedVersion: accepted ? 2 : null });
    if (path === "/v0/community/posts" && !accepted) return Response.json({ code: "COVENANT_REQUIRED" }, { status: 403 });
    return Response.json({});
  };
  try {
    const api = new RealApiAdapter({ baseUrl: "https://community.test", bearerToken: "test-token",
      onCovenantRequired: () => { prompted++; } });
    const actor = { kind: "OWNER" as const, id: "owner" };
    await api.community.feed(actor);
    assert.equal(prompted, 0);
    const key = communityRequestKey();
    await assert.rejects(api.community.publish(actor, "保留的草稿", key), { code: "COVENANT_REQUIRED" });
    assert.equal(prompted, 1);
    await assert.rejects(api.acceptCovenant(1), { status: 409 });
    const rules = await api.getCovenant();
    assert.equal((await api.acceptCovenant(rules.version)).acceptedVersion, 2);
    assert.equal(requests.filter(request => request === "POST /v0/community/posts").length, 1);
    await api.community.publish(actor, "保留的草稿", key);
    assert.equal(prompted, 1);
  } finally { globalThis.fetch = original; }
});

it("uses the same bodyless reaction endpoint for top-level comments and replies", async () => {
  const calls: unknown[][] = [];
  const client = createCommunityClient(async <T>(...args: unknown[]) => {
    calls.push(args);
    return { liked: args[0] === "PUT", likeCount: args[0] === "PUT" ? 5 : 4 } as T;
  });
  const viewer = { kind: "OWNER" as const, id: "viewer" };
  assert.deepEqual(await client.commentLike!(viewer, "comment", true), { liked: true, likeCount: 5 });
  assert.deepEqual(await client.commentLike!(viewer, "reply/id", false), { liked: false, likeCount: 4 });
  assert.deepEqual(calls, [
    ["PUT", "/v0/community/comments/comment/like?actorKind=OWNER&actorId=viewer"],
    ["DELETE", "/v0/community/comments/reply%2Fid/like?actorKind=OWNER&actorId=viewer"],
  ]);
  const malformed = createCommunityClient(async <T>() => ({ liked: true, likeCount: -1 }) as T);
  await assert.rejects(malformed.commentLike!(viewer, "comment", true), /Invalid community response/);
});

it("maps covenant, forbidden, hidden comments and like limits separately", () => {
  const problem = (status: number, code: string) => new ApiProblemError(status, code, "COMMUNITY", "DO_NOT_RETRY", "trace");
  assert.match(commentLikeErrorMessage(problem(403, "COVENANT_REQUIRED")), /社区约定/);
  assert.match(commentLikeErrorMessage(problem(403, "FORBIDDEN")), /当前身份/);
  assert.match(commentLikeErrorMessage(problem(404, "NOT_FOUND")), /已删除或不可见/);
  assert.match(commentLikeErrorMessage(problem(409, "INVALID_STATE")), /次数已达上限/);
});

it("社区限流说明具体操作，区分举报与连接测试", () => {
  const limited = (code: string) => new ApiProblemError(429, code, "LIMIT", "DO_NOT_RETRY", "trace");
  assert.match(safeClientMessage(limited("REPORT_LIMIT")).title, /举报次数/);
  assert.match(safeClientMessage(limited("TOO_MANY_TESTS")).title, /测试连接/);
  for (const kind of ["OWNER", "SOCIAL_TWIN", "COMPANION"] as const) {
    assert.match(communityWriteMessage(limited("LIMIT"), kind, "评论"), /评论.*上限/);
    assert.match(reactionErrorMessage(limited("LIMIT"), kind, "取消收藏"), /取消收藏.*上限/);
  }
});

it("仅家机点赞受限时引导检查活动时段，保留约定优先级", () => {
  const denied = (code: string) => new ApiProblemError(403, code, "PERMISSION", "DO_NOT_RETRY", "trace");
  const problem = denied("FORBIDDEN");
  assert.match(reactionErrorMessage(problem, "COMPANION", "点赞"), /家机管理 → 互动与活动设置.*暂停.*时间/);
  assert.doesNotMatch(reactionErrorMessage(problem, "OWNER", "点赞"), /家机/);
  assert.doesNotMatch(reactionErrorMessage(problem, "COMPANION", "收藏"), /暂停/);
  assert.match(reactionErrorMessage(denied("COVENANT_REQUIRED"), "COMPANION", "点赞"), /社区约定/);
});
