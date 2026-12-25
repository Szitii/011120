import assert from "node:assert/strict";
import { it } from "node:test";
import { handleCommunityRequest } from "../src/community/http.ts";
import { PostgresCommunityAdapter } from "../src/community/postgres.ts";
import type { CommunityCommand, CommunityRead, CommunityPort, CommunitySearch, FollowList } from "../src/community/port.ts";
import type { AuthenticatedOwnerSession } from "../src/http/types.ts";
import type { OwnerApiPort } from "../src/owner/port.ts";
import type { MvpHttpRequest } from "../src/base/http.ts";
import { PostgresPersistenceError, type SqlExecutor } from "../src/persistence/postgres/types.ts";
import { MvpApiBoundary } from "../src/http/mvp-api.ts";

const ownerId = "00000000-0000-0000-0000-0000000001a1";
const target = "00000000-0000-0000-0000-0000000005a1";
const query = `actorKind=OWNER&actorId=${ownerId}`;
const reads: CommunityRead[] = []; const commands: CommunityCommand[] = []; const follows: FollowList[] = [];
const likes: unknown[][] = []; const commentLikes: unknown[][] = []; const pages: unknown[][] = []; const searches: CommunitySearch[] = []; const readAll: unknown[][] = []; const decided: unknown[][] = [];
let agreed = true;
const community: CommunityPort = {
  covenantOk: async () => agreed,
  read: async input => { reads.push(input); return { items: [], nextCursor: null }; },
  command: async input => { commands.push(input); return { id: target }; },
  like: async (...args) => { likes.push(args); return { liked: args[2], likeCount: args[2] ? 1 : 0 }; },
  commentLike: async (...args) => { commentLikes.push(args); return { liked: args[2], likeCount: args[2] ? 1 : 0 }; },
  agentLike: async () => ({}),
  likers: async (...args) => { pages.push(["likers", ...args]); return { items: [], nextCursor: null }; },
  badges: async (...args) => { pages.push(["badges", ...args]); return { public: true, items: [] }; },
  bookmark: async (...args) => { pages.push(["bookmark", ...args]); return { bookmarked: args[2] }; },
  liked: async (...args) => { pages.push(["liked", ...args]); return { items: [], nextCursor: null }; },
  bookmarks: async (...args) => { pages.push(["bookmarks", ...args]); return { items: [], nextCursor: null }; },
  replies: async (...args) => { pages.push(["replies", ...args]); return { items: [], nextCursor: null }; },
  humanProfileSettings: async () => ({ displayName: "Sample", bio: "", revision: 1 }),
  saveHumanProfile: async (_actor, settings) => settings,
  followList: async input => { follows.push(input); return { items: [], nextCursor: null }; },
  search: async input => { searches.push(input); return { items: [], nextCursor: null }; },
  topics: async (...args) => { pages.push(["topics", ...args]); return { items: [] }; },
  readNotifications: async (...args) => { readAll.push(args); return { read: 2 }; },
  agentSettings: async () => ({}),
  saveAgentSettings: async () => ({}),
  agentCommand: async () => ({}),
  agentDrafts: async () => ({}),
  decideAgentDraft: async (...args) => { decided.push(args); return {}; },
};
const session: AuthenticatedOwnerSession = { ownerId, owner: {} as OwnerApiPort, community };
const request = (path: string, method = "GET", body?: unknown): MvpHttpRequest => ({
  method, url: `/v0/community/${path}${path.includes("?") ? "&" : "?"}${query}`,
  headers: { "Content-Type": "application/json", "Idempotency-Key": "stable-community-test-key", Authorization: "Bearer test" },
  ...(body === undefined ? {} : { body }),
});

it("routes community reads with explicit actor context and deterministic keyset cursors", async () => {
  for (const path of ["profile", `profile/${target}`, "feed", `feed?mode=FOLLOWING&filter=AI&authorId=${target}&cursor=2026-11-21T12:00:00Z|${target}`, `posts/${target}`, "notifications"]) {
    assert.equal((await handleCommunityRequest(request(path), session, "trace"))?.status, 200);
  }
  assert.equal(reads[3]!.mode, "FOLLOWING"); assert.equal(reads[3]!.beforeId, target);
  assert.equal(reads[3]!.actor.id, ownerId);
  assert.equal((await handleCommunityRequest(request("missing"), session, "t"))?.status, 404);
  assert.equal(await handleCommunityRequest({ method: "GET", url: "/other" }, session, "t"), undefined);
  assert.equal((await handleCommunityRequest(request("feed"), { ownerId, owner: session.owner }, "t"))?.status, 501);
});

it("routes all mutations, hashes retry keys and refuses client-selected provenance", async () => {
  const cases = [
    request("posts", "POST", { body: " hello " }), request(`posts/${target}/comments`, "POST", { body: "comment" }),
    request(`following/${target}`, "PUT"), request(`following/${target}`, "DELETE"),
    request(`posts/${target}`, "DELETE"), request(`comments/${target}`, "DELETE"), request(`notifications/${target}/read`, "PUT"),
  ];
  for (const req of cases) assert.ok([200,201].includes((await handleCommunityRequest(req, session, "t"))!.status));
  assert.equal(commands[0]!.body, "hello"); assert.match(commands[0]!.keyHash, /^[a-f0-9]{64}$/);
  await handleCommunityRequest(cases[0]!, session, "t");
  assert.equal(commands[0]!.requestHash, commands.at(-1)!.requestHash);
  assert.equal(commands[0]!.keyHash, commands.at(-1)!.keyHash);
  assert.equal((await handleCommunityRequest(request("unsupported", "PATCH"), session, "t"))?.status, 404);
});

it("takes who can see a post and who is mentioned, and keeps a plain post's hash as it was", async () => {
  const send = async (path: string, body: unknown) => {
    const response = await handleCommunityRequest(request(path, "POST", body), session, "t");
    assert.equal(response?.status, 201);
    return commands.at(-1)!;
  };
  const plain = await send("posts", { body: "hi" });
  assert.deepEqual([plain.visibility, plain.mentions], [undefined, undefined]);
  const followers = await send("posts", { body: "hi", visibility: "FOLLOWERS", mentions: [target, target] });
  assert.deepEqual([followers.visibility, followers.mentions], ["FOLLOWERS", [target]], "repeated mentions are sent once");
  assert.deepEqual((await send(`posts/${target}/comments`, { body: "hi", mentions: [ownerId] })).mentions, [ownerId]);
  for (const [path, body] of [["posts", { body: "x", visibility: "FRIENDS" }], ["posts", { body: "x", mentions: "everyone" }],
    ["posts", { body: "x", mentions: ["not-a-uuid"] }], ["posts", { body: "x", mentions: Array(11).fill(target) }],
    ["posts", { body: "x", mentions: [7] }], [`posts/${target}/comments`, { body: "x", visibility: "PRIVATE" }]] as const) {
    await assert.rejects(handleCommunityRequest(request(path, "POST", body), session, "t"), { code: "INVALID_INPUT" }, JSON.stringify(body));
  }
});

it("takes the images of a new post: uploaded files named by their path, nine at most", async () => {
  const send = async (path: string, body: unknown) => {
    const response = await handleCommunityRequest(request(path, "POST", body), session, "t");
    assert.equal(response?.status, 201);
    return commands.at(-1)!;
  };
  const file = (n: number, type = "jpg") => `${ownerId}/00000000-0000-4000-8000-${String(n).padStart(12, "0")}.${type}`;
  assert.equal((await send("posts", { body: "hi" })).media, undefined);
  assert.deepEqual((await send("posts", { body: "hi", media: [] })).media, []);
  assert.deepEqual((await send("posts", { body: "hi", media: [{ path: file(1), width: 1080, height: 1440, alt: " 晚霞 " }, { path: file(2, "webp"), alt: "  " }] })).media,
    [{ path: file(1), width: 1080, height: 1440, alt: "晚霞" }, { path: file(2, "webp") }]);
  const mediaOnly = await send("posts", { body: "   ", media: [{ path: file(1) }] });
  assert.equal(mediaOnly.body, "");
  assert.deepEqual(mediaOnly.media, [{ path: file(1) }]);
  await assert.rejects(handleCommunityRequest(request("posts", "POST", { body: "   ", media: [] }), session, "t"), { code: "INVALID_INPUT" });
  await assert.rejects(handleCommunityRequest(request(`posts/${target}/comments`, "POST", { body: "   " }), session, "t"), { code: "INVALID_INPUT" });
  assert.equal((await send("posts", { body: "hi", media: Array.from({ length: 9 }, (_, i) => ({ path: file(i) })) })).media!.length, 9);
  for (const media of ["a.jpg", [file(1)], [{ path: "a.jpg" }], [{ path: `../${file(1)}` }], [{ path: file(1, "gif") }], [{ path: file(1).toUpperCase() }],
    [{ path: file(1), width: 0 }], [{ path: file(1), height: 1.5 }], [{ path: file(1), width: 100_000 }], [{ path: file(1), alt: 7 }],
    [{ path: file(1), alt: "字".repeat(201) }], [{ path: file(1), url: "https://x" }], [{ path: file(1) }, { path: file(1) }],
    Array.from({ length: 10 }, (_, i) => ({ path: file(i) }))]) {
    await assert.rejects(handleCommunityRequest(request("posts", "POST", { body: "x", media }), session, "t"), { code: "INVALID_INPUT" }, JSON.stringify(media).slice(0, 90));
  }
  await assert.rejects(handleCommunityRequest(request(`posts/${target}/comments`, "POST", { body: "x", media: [] }), session, "t"), { code: "INVALID_INPUT" },
    "comments carry no images");
});

it("likes and unlikes a post as the chosen identity, without a retry key", async () => {
  const bare = (method: string, body?: unknown): MvpHttpRequest => ({ method, url: `/v0/community/posts/${target}/like?${query}`,
    headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body }) });
  const liked = await handleCommunityRequest(bare("PUT"), session, "t");
  assert.deepEqual([liked?.status, liked?.body], [200, { liked: true, likeCount: 1 }]);
  assert.deepEqual((await handleCommunityRequest(bare("DELETE"), session, "t"))?.body, { liked: false, likeCount: 0 });
  assert.deepEqual(likes, [[{ kind: "OWNER", id: ownerId }, target, true], [{ kind: "OWNER", id: ownerId }, target, false]]);
  const before = commands.length;
  await assert.rejects(handleCommunityRequest(bare("PUT", { liked: true }), session, "t"), { code: "INVALID_INPUT" });
  await assert.rejects(handleCommunityRequest(request("posts/not-a-uuid/like", "PUT"), session, "t"), { code: "INVALID_INPUT" });
  assert.equal((await handleCommunityRequest(request(`posts/${target}/like`, "POST"), session, "t"))?.status, 404);
  assert.equal(commands.length, before, "a like never goes through the command path");
});

it("likes and unlikes a comment or a reply the same way, without a retry key", async () => {
  const bare = (method: string, body?: unknown): MvpHttpRequest => ({ method, url: `/v0/community/comments/${target}/like?${query}`,
    headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body }) });
  const liked = await handleCommunityRequest(bare("PUT"), session, "t");
  assert.deepEqual([liked?.status, liked?.body], [200, { liked: true, likeCount: 1 }]);
  assert.deepEqual((await handleCommunityRequest(bare("DELETE"), session, "t"))?.body, { liked: false, likeCount: 0 });
  assert.deepEqual(commentLikes, [[{ kind: "OWNER", id: ownerId }, target, true], [{ kind: "OWNER", id: ownerId }, target, false]]);
  const before = [commands.length, likes.length];
  await assert.rejects(handleCommunityRequest(bare("PUT", { liked: true }), session, "t"), { code: "INVALID_INPUT" });
  await assert.rejects(handleCommunityRequest(request("comments/not-a-uuid/like", "PUT"), session, "t"), { code: "INVALID_INPUT" });
  assert.equal((await handleCommunityRequest(request(`comments/${target}/like`, "POST"), session, "t"))?.status, 404);
  assert.deepEqual([commands.length, likes.length], before, "a comment like is neither a command nor a post like");
});

it("refuses writing without the community's rules agreed to, and only writing", async () => {
  const run = (path: string, method: string, body?: unknown) => handleCommunityRequest(
    { method, url: `/v0/community/${path}?${query}`, headers: { "Content-Type": "application/json", "Idempotency-Key": "covenant-test-key-0001" },
      ...(body === undefined ? {} : { body }) }, session, "t");
  agreed = false;
  try {
    for (const [path, method] of [["posts", "POST"], [`posts/${target}/comments`, "POST"], [`posts/${target}/like`, "PUT"],
      [`comments/${target}/like`, "PUT"], [`following/${target}`, "PUT"], [`agent/drafts/${target}/publish`, "POST"], ["agent/post", "POST"]] as const) {
      assert.deepEqual([(await run(path, method, {}))?.status, (await run(path, method, {}))?.body], [403, { code: "COVENANT_REQUIRED" }], `${method} ${path}`);
    }
    const before = [commands.length, likes.length];
    assert.equal((await run("feed", "GET"))?.status, 200, "reading stays open");
    assert.equal((await run(`posts/${target}/like`, "DELETE"))?.status, 200, "taking a like back stays open");
    assert.equal((await run(`comments/${target}/like`, "DELETE"))?.status, 200, "taking a comment like back stays open");
    assert.equal((await run(`posts/${target}`, "DELETE"))?.status, 200, "deleting one's own stays open");
    assert.notEqual(await run(`reports/posts/${target}`, "POST", { reason: "SPAM" }).then(r => r?.status, () => "checked further"), 403,
      "reporting stays open");
    assert.ok(commands.length > before[0]! && likes.length > before[1]!);
  } finally { agreed = true; }
});

it("bookmarks a post, and pages bookmarks, likers and replies with the shared cursor", async () => {
  const me = { kind: "OWNER", id: ownerId };
  const run = async (path: string, method = "GET", body?: unknown) => (await handleCommunityRequest(
    { method, url: `/v0/community/${path}${path.includes("?") ? "&" : "?"}${query}`, headers: { "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body }) }, session, "t"))!;
  pages.length = 0;
  const before = commands.length;
  assert.deepEqual((await run(`posts/${target}/bookmark`, "PUT")).body, { bookmarked: true });
  assert.deepEqual((await run(`posts/${target}/bookmark`, "DELETE")).body, { bookmarked: false });
  await assert.rejects(run(`posts/${target}/bookmark`, "PUT", {}), { code: "INVALID_INPUT" }, "a bookmark has no body");
  await assert.rejects(run("posts/x/bookmark", "PUT"), { code: "INVALID_INPUT" });
  assert.equal((await run(`posts/${target}/bookmark`, "POST")).status, 404);
  const cursor = `2026-11-28T10:00:00.123456+00:00|${target}`;
  assert.equal((await run("bookmarks")).status, 200);
  await run(`bookmarks?cursor=${encodeURIComponent(cursor)}`);
  await run(`liked?cursor=${encodeURIComponent(cursor)}`);
  await run(`posts/${target}/likes?cursor=${encodeURIComponent(cursor)}`);
  await run(`comments/${target}/replies`);
  await run(`profile/${target}/badges`);
  assert.deepEqual(pages, [["bookmark", me, target, true], ["bookmark", me, target, false], ["bookmarks", me, null, null],
    ["bookmarks", me, "2026-11-28T10:00:00.123456+00:00", target], ["liked", me, "2026-11-28T10:00:00.123456+00:00", target], ["likers", me, target, "2026-11-28T10:00:00.123456+00:00", target],
    ["replies", me, target, null, null], ["badges", me, target]]);
  await assert.rejects(run("profile/x/badges"), { code: "INVALID_INPUT" });
  await assert.rejects(run("bookmarks?cursor=nope"), { code: "INVALID_INPUT" });
  await assert.rejects(run("comments/x/replies"), { code: "INVALID_INPUT" });
  assert.equal((await run(`comments/${target}/replies`, "POST")).status, 404);
  assert.equal(commands.length, before, "none of these goes through the command path");
});

it("takes the comment a new comment answers, on comments only", async () => {
  const reply = await handleCommunityRequest(request(`posts/${target}/comments`, "POST", { body: "回你", replyToCommentId: ownerId }), session, "t");
  assert.equal(reply?.status, 201);
  assert.equal(commands.at(-1)!.replyTo, ownerId);
  await handleCommunityRequest(request(`posts/${target}/comments`, "POST", { body: "不是回复" }), session, "t");
  assert.equal(commands.at(-1)!.replyTo, undefined);
  for (const replyToCommentId of ["x", 7, null]) {
    await assert.rejects(handleCommunityRequest(request(`posts/${target}/comments`, "POST", { body: "x", replyToCommentId }), session, "t"), { code: "INVALID_INPUT" });
  }
  await assert.rejects(handleCommunityRequest(request("posts", "POST", { body: "x", replyToCommentId: ownerId }), session, "t"), { code: "INVALID_INPUT" },
    "a post answers no comment");
});

it("counts post length in characters like the database, so emoji are not counted twice", async () => {
  const emoji = "\u{1F600}"; // one character, two UTF-16 code units
  assert.equal((await handleCommunityRequest(request("posts", "POST", { body: emoji.repeat(4000) }), session, "t"))?.status, 201);
  await assert.rejects(handleCommunityRequest(request("posts", "POST", { body: emoji.repeat(4001) }), session, "t"));
});

it("rejects malformed contexts, cursors, bodies and missing retry keys before persistence", async () => {
  const bad = [
    { method: "GET", url: "/v0/community/feed" },
    { method: "GET", url: `/v0/community/feed?actorKind=INVALID&actorId=${ownerId}` },
    request("feed?filter=SECRET"), request("feed?mode=SECRET"), request("feed?cursor=bad"),
    request(`feed?cursor=bad|${target}`), request("profile/bad"), request("feed?authorId=bad"),
    request("posts", "POST", { body: "x", source: "AUTONOMOUS" }), request("posts", "POST", { body: "  " }),
    request("posts", "POST", []), request("posts", "POST", { body: 4 }), request("posts", "POST"),
    request("posts", "POST", { body: "x".repeat(4001) }),
    request(`posts/${target}/comments`, "POST", { body: "x".repeat(2001) }),
    request(`following/${target}`, "PUT", { source: "AUTONOMOUS" }),
    { ...request("posts", "POST", { body: "x" }), headers: { "Idempotency-Key": "stable-community-test-key" } },
    { ...request("posts", "POST", { body: "x" }), headers: { "Content-Type": "application/json" } },
  ];
  for (const req of bad) await assert.rejects(handleCommunityRequest(req, session, "t"), e => e instanceof PostgresPersistenceError && e.code === "INVALID_INPUT");
});

it("runs community routing after authentication and uses the existing safe error envelope", async () => {
  const api = new MvpApiBoundary({ sessions: { resolve: async () => session } });
  assert.equal((await api.handle({ method: "GET", url: "/v0/community/feed" })).status, 401);
  assert.equal((await api.handle(request("feed"))).status, 200);
  const denied = new MvpApiBoundary({ sessions: { resolve: async () => ({ ...session, community: {
    ...community,
    read: async () => { throw new PostgresPersistenceError("NOT_FOUND", "secret database text"); }, command: community.command,
  } }) } });
  const result = await denied.handle(request("notifications"));
  assert.equal(result.status, 404); assert.ok(!JSON.stringify(result.body).includes("secret database text"));
});

it("accepts only profile fields and revision, trims display text, and supports Unicode", async () => {
  const get = await handleCommunityRequest(request("profile/settings"), session, "trace");
  assert.equal(get?.status, 200);
  const legal = { displayName: " 新昵称 🐾 ", bio: " 第一行\r\n第二行 ", revision: 1 };
  const saved = await handleCommunityRequest(request("profile/settings", "PUT", legal), session, "trace");
  assert.equal(saved?.status, 200);
  assert.equal(saved?.headers["cache-control"], "no-store");
  assert.deepEqual(saved?.body, { displayName: "新昵称 🐾", bio: "第一行\n第二行", revision: 1 });
  const malformed = [
    { ...legal, actorId: target }, { ...legal, handle: "someone" }, { ...legal, displayName: " " },
    { ...legal, displayName: "first\nsecond" }, { ...legal, displayName: "x".repeat(81) },
    { ...legal, bio: "invalid\0bio" }, { ...legal, bio: "界".repeat(501) },
    { ...legal, revision: 0 }, { ...legal, revision: 1.5 }, { ...legal, revision: "1" },
    { ...legal, revision: 2147483648 }, null, [],
  ];
  for (const body of malformed) {
    await assert.rejects(handleCommunityRequest(request("profile/settings", "PUT", body), session, "trace"),
      error => error instanceof PostgresPersistenceError && error.code === "INVALID_INPUT");
  }
  await assert.rejects(handleCommunityRequest({ ...request("profile/settings", "PUT", legal), headers: {} }, session, "trace"),
    error => error instanceof PostgresPersistenceError && error.code === "INVALID_INPUT");
});

it("parameterizes all PostgreSQL community inputs and validates payload shape", async () => {
  const calls: { text: string; values: readonly unknown[] }[] = [];
  const executor: SqlExecutor = { async query<T extends Record<string, unknown>>(text: string, values: readonly unknown[]) {
    calls.push({ text, values }); return { rows: [{ payload: { ok: true } } as unknown as T], rowCount: 1 };
  } };
  const adapter = new PostgresCommunityAdapter(executor);
  await adapter.read(reads[0]!); await adapter.command(commands[0]!);
  await adapter.like({ kind: "OWNER", id: ownerId }, target, true);
  assert.deepEqual([calls[2]!.text, calls[2]!.values], ["select public.community_like($1,$2,$3,$4) as payload", ["OWNER", ownerId, target, true]]);
  await adapter.search({ actor: { kind: "OWNER", id: ownerId }, query: "100%_'; drop", category: "POST", beforeAt: "2026-11-21T12:00:00Z", beforeId: target });
  assert.deepEqual([calls.at(-1)!.text, calls.at(-1)!.values], ["select public.community_search($1,$2,$3,$4,$5,$6) as payload",
    ["OWNER", ownerId, "100%_'; drop", "POST", "2026-11-21T12:00:00Z", target]], "the words go as a value, never into the statement");
  await adapter.readNotifications({ kind: "OWNER", id: ownerId }, null);
  assert.deepEqual([calls.at(-1)!.text, calls.at(-1)!.values], ["select public.community_read_notifications($1,$2,$3) as payload", ["OWNER", ownerId, null]]);
  const me = { kind: "OWNER" as const, id: ownerId };
  await adapter.bookmark(me, target, true);
  assert.deepEqual([calls.at(-1)!.text, calls.at(-1)!.values], ["select public.community_bookmark($1,$2,$3,$4) as payload", ["OWNER", ownerId, target, true]]);
  await adapter.liked(me, "t", target);
  assert.deepEqual([calls.at(-1)!.text, calls.at(-1)!.values], ["select public.community_liked($1,$2,$3,$4) as payload", ["OWNER", ownerId, "t", target]]);
  await adapter.bookmarks(me, "t", target);
  assert.deepEqual([calls.at(-1)!.text, calls.at(-1)!.values], ["select public.community_bookmarks($1,$2,$3,$4) as payload", ["OWNER", ownerId, "t", target]]);
  await adapter.commentLike(me, target, false);
  assert.deepEqual([calls.at(-1)!.text, calls.at(-1)!.values], ["select public.community_comment_like($1,$2,$3,$4) as payload", ["OWNER", ownerId, target, false]]);
  await adapter.agentLike(ownerId, target, true);
  assert.deepEqual([calls.at(-1)!.text, calls.at(-1)!.values], ["select public.agent_like($1,$2,$3) as payload", [ownerId, target, true]]);
  await adapter.likers(me, target, null, null);
  assert.deepEqual([calls.at(-1)!.text, calls.at(-1)!.values], ["select public.community_likers($1,$2,$3,$4,$5) as payload", ["OWNER", ownerId, target, null, null]]);
  await adapter.replies(me, target, "t", target);
  assert.deepEqual([calls.at(-1)!.text, calls.at(-1)!.values], ["select public.community_replies($1,$2,$3,$4,$5) as payload", ["OWNER", ownerId, target, "t", target]]);
  await adapter.readNotifications({ kind: "OWNER", id: ownerId }, null);
  assert.deepEqual([calls.at(-1)!.text, calls.at(-1)!.values], ["select public.community_read_notifications($1,$2,$3) as payload", ["OWNER", ownerId, null]]);
  assert.equal(calls[0]!.values[1], ownerId);
  // A post goes through the wrapper that also takes the visibility and the mentions.
  assert.deepEqual([calls[1]!.text, calls[1]!.values.slice(2, 6)],
    ["select public.community_publish($1,$2,$3,$4,$5,$6::uuid[],$7,$8,$9::jsonb,$10) as payload", [null, "hello", null, []]]);
  assert.equal(calls[1]!.values[8], null, "no images named: null");
  assert.equal(calls[1]!.values[9], null, "not a reply: null");
  assert.ok(!calls[1]!.text.includes("hello"));
  await adapter.command({ ...commands[0]!, media: [{ path: "a/b.jpg", width: 3 }] });
  assert.equal(calls.at(-1)!.values[8], '[{"path":"a/b.jpg","width":3}]');
  await adapter.command({ ...commands[0]!, action: "COMMENT", targetId: target, mentions: [ownerId] });
  assert.deepEqual(calls.at(-1)!.values.slice(2, 6), [target, "hello", null, [ownerId]]);
  await adapter.command({ ...commands[0]!, action: "FOLLOW", targetId: target, body: null });
  assert.match(calls.at(-1)!.text, /community_command/);
  for (const payload of [null, 2, [], undefined]) {
    const bad = new PostgresCommunityAdapter({ query: async () => ({ rows: [{ payload }], rowCount: 1 }) } as SqlExecutor);
    await assert.rejects(bad.read(reads[0]!), e => e instanceof PostgresPersistenceError && e.code === "DATABASE_ERROR");
  }
  for (const [state, expected] of [["P0001","NOT_FOUND"],["22023","INVALID_INPUT"],["22P02","INVALID_INPUT"],["23514","INVALID_INPUT"],["23505","CONFLICT"],["42501","FORBIDDEN"],["55000","INVALID_STATE"],["08006","DATABASE_UNAVAILABLE"],["53300","DATABASE_UNAVAILABLE"],["57P01","DATABASE_UNAVAILABLE"],["XX000","DATABASE_ERROR"],["ECONNREFUSED","DATABASE_UNAVAILABLE"],[undefined,"DATABASE_UNAVAILABLE"]]) {
    const broken = new PostgresCommunityAdapter({ query: async () => { throw { code: state }; } });
    await assert.rejects(broken.read(reads[0]!), e => e instanceof PostgresPersistenceError && e.code === expected);
  }
});

it("validates protection commands and binds reports and the block list to the verified actor", async () => {
  assert.equal((await handleCommunityRequest(request("blocks"), session, "t"))?.status, 200);
  assert.equal(reads.at(-1)?.resource, "blocks");
  for (const method of ["PUT", "DELETE"]) {
    assert.equal((await handleCommunityRequest(request(`blocks/${target}`, method), session, "t"))?.status, 200);
    assert.equal(commands.at(-1)?.action, method === "PUT" ? "BLOCK" : "UNBLOCK");
  }
  for (const [kind, action] of [["actors","REPORT_ACTOR"],["posts","REPORT_POST"],["comments","REPORT_COMMENT"]]) {
    assert.equal((await handleCommunityRequest(request(`reports/${kind}/${target}`, "POST",
      { reason: "PRIVACY", details: "  confidential information  " }), session, "t"))?.status, 200);
    assert.equal(commands.at(-1)?.action, action);
    assert.deepEqual(JSON.parse(commands.at(-1)!.body!), { reason: "PRIVACY", details: "confidential information" });
  }
  for (const body of [null, [], {}, { reason: "INVALID", details: "" }, { reason: "SPAM", details: 3 },
    { reason: "SPAM", details: "x".repeat(1001) }, { reason: "SPAM", details: "\0" },
    { reason: "SPAM", details: "", reporterId: target }]) {
    await assert.rejects(handleCommunityRequest(request(`reports/posts/${target}`, "POST", body), session, "t"),
      (e: unknown) => e instanceof PostgresPersistenceError && e.code === "INVALID_INPUT");
  }
  await assert.rejects(handleCommunityRequest({ ...request(`reports/actors/${target}`, "POST",
    { reason: "OTHER", details: "" }), headers: { "Idempotency-Key": "stable-community-test-key" } }, session, "t"),
    (e: unknown) => e instanceof PostgresPersistenceError && e.code === "INVALID_INPUT");
  assert.equal((await handleCommunityRequest(request(`reports/unknown/${target}`, "POST"), session, "t"))?.status, 404);
});

it("searches identities and posts: the words, a category, and the cursor of the posts", async () => {
  const run = async (path: string) => {
    assert.equal((await handleCommunityRequest(request(path), session, "t"))?.status, 200, path);
    return searches.at(-1)!;
  };
  assert.deepEqual(await run(`search?q=${encodeURIComponent(" @小光 ")}`),
    { actor: { kind: "OWNER", id: ownerId }, query: "@小光", category: "ALL", beforeAt: null, beforeId: null });
  const paged = await run(`search?q=rain&category=POST&cursor=2026-11-21T12:00:00Z|${target}`);
  assert.deepEqual([paged.category, paged.beforeAt, paged.beforeId], ["POST", "2026-11-21T12:00:00Z", target]);
  for (const category of ["HUMAN", "AI"]) assert.equal((await run(`search?q=a&category=${category}`)).category, category);
  assert.equal((await run(`search?q=${"\u{1F600}".repeat(64)}`)).query.length, 128, "64 characters, counted like the database counts");
  const before = searches.length;
  for (const path of ["search", "search?q=", "search?q=%20%20", "search?q=@", "search?q=@%20", `search?q=${"a".repeat(65)}`,
    "search?q=a&category=TAG", "search?q=a%00b", "search?q=a&cursor=bad", `search?q=a&cursor=bad|${target}`]) {
    await assert.rejects(handleCommunityRequest(request(path), session, "t"), { code: "INVALID_INPUT" }, path);
  }
  assert.equal(searches.length, before, "a refused search never reaches the database");
  assert.equal((await handleCommunityRequest(request("search?q=a", "POST", {}), session, "t"))?.status, 404);
  assert.equal((await handleCommunityRequest(request("search/more?q=a"), session, "t"))?.status, 404);
});

it("marks every notice read up to the moment the app names, or up to now", async () => {
  const put = (body?: unknown) => handleCommunityRequest(request("notifications/read", "PUT", body), session, "t");
  const all = await put();
  assert.deepEqual([all?.status, all?.body, readAll.at(-1)], [200, { read: 2 }, [{ kind: "OWNER", id: ownerId }, null]]);
  await put({});
  assert.equal(readAll.at(-1)![1], null);
  // Passed on as the app sent it: PostgreSQL's microseconds must survive.
  await put({ before: "2026-11-27T08:21:51.998307+00:00" });
  assert.equal(readAll.at(-1)![1], "2026-11-27T08:21:51.998307+00:00");
  await put({ before: "2026-11-27T08:21:51.998Z" });
  assert.equal(readAll.at(-1)![1], "2026-11-27T08:21:51.998Z");
  const before = readAll.length;
  for (const body of [[], "now", { before: 1795767712 }, { before: "yesterday" }, { before: "2026-11-27" }, { before: "2026-13-41T00:00:00Z" },
    { before: "2026-11-27T08:21:51+16:00" }, { before: null }, { before: "2026-11-27T08:21:51Z", all: true }]) {
    await assert.rejects(put(body), { code: "INVALID_INPUT" }, JSON.stringify(body));
  }
  await assert.rejects(handleCommunityRequest({ ...request("notifications/read", "PUT", { before: "2026-11-27T08:21:51Z" }), headers: {} }, session, "t"),
    { code: "INVALID_INPUT" }, "a body needs its content type");
  assert.equal(readAll.length, before);
  assert.equal(commands.at(-1)?.action === "READ_NOTIFICATION" && commands.at(-1)?.targetId === "read", false, "never taken for one notice named read");
  assert.equal((await handleCommunityRequest(request("notifications/read", "POST", {}), session, "t"))?.status, 404);
});

it("lists the caller's own following and followers with the shared keyset cursor", async () => {
  assert.equal((await handleCommunityRequest(request("following"), session, "t"))?.status, 200);
  assert.equal((await handleCommunityRequest(request(`followers?cursor=2026-11-21T12:00:00Z|${target}`), session, "t"))?.status, 200);
  assert.deepEqual(follows.map(f => [f.direction, f.beforeAt, f.beforeId]), [
    ["FOLLOWING", null, null], ["FOLLOWERS", "2026-11-21T12:00:00Z", target],
  ]);
  await assert.rejects(handleCommunityRequest(request("following?cursor=bad"), session, "t"));
  assert.equal((await handleCommunityRequest(request("following/extra"), session, "t"))?.status, 404);
});

it("reads topics: the feed of one topic, and topics by prefix or the hot list", async () => {
  const feed = async (topic: string) => {
    assert.equal((await handleCommunityRequest(request(`feed?topic=${encodeURIComponent(topic)}&filter=AI`), session, "t"))?.status, 200);
    return reads.at(-1)!;
  };
  assert.deepEqual([(await feed(" #深夜对话 ")).topic, reads.at(-1)!.filter, reads.at(-1)!.resource], ["深夜对话", "AI", "feed"]);
  assert.equal((await feed("AI🐾")).topic, "AI🐾");
  assert.equal((await handleCommunityRequest(request("feed"), session, "t"))?.status, 200);
  assert.ok(!("topic" in reads.at(-1)!), "no topic: the feed as before");
  for (const topic of ["", "#", "a b", "#a#b", "x".repeat(33), "a\u0001"]) {
    await assert.rejects(handleCommunityRequest(request(`feed?topic=${encodeURIComponent(topic)}`), session, "t"), { code: "INVALID_INPUT" }, topic);
  }
  const topics = async (path: string) => {
    assert.deepEqual((await handleCommunityRequest(request(path), session, "t"))?.body, { items: [] });
    return pages.at(-1)!;
  };
  assert.deepEqual(await topics("topics"), ["topics", { kind: "OWNER", id: ownerId }, null, 20]);
  assert.deepEqual((await topics("topics?q=%20")).slice(2), [null, 20], "an empty q is the hot list");
  assert.deepEqual((await topics("topics?q=%23%E6%B7%B1&limit=5")).slice(2), ["深", 5]);
  assert.deepEqual((await topics("topics?limit=50")).slice(2), [null, 50]);
  for (const path of ["topics?limit=0", "topics?limit=51", "topics?limit=05", "topics?limit=x", "topics?q=a%20b"]) {
    await assert.rejects(handleCommunityRequest(request(path), session, "t"), { code: "INVALID_INPUT" }, path);
  }
  assert.equal((await handleCommunityRequest(request("topics/x"), session, "t"))?.status, 404);

  const calls: { text: string; values: readonly unknown[] }[] = [];
  const adapter = new PostgresCommunityAdapter({ async query<T extends Record<string, unknown>>(text: string, values: readonly unknown[]) {
    calls.push({ text, values }); return { rows: [{ payload: { items: [] } } as unknown as T], rowCount: 1 };
  } });
  await adapter.read({ ...reads[0]!, resource: "feed", topic: "AI" });
  assert.deepEqual([calls[0]!.text, calls[0]!.values[2]], ["select public.community_topic_feed($1,$2,$3,$4,$5,$6,$7,$8) as payload", "AI"]);
  await adapter.topics({ kind: "OWNER", id: ownerId }, "深", 5);
  assert.deepEqual([calls[1]!.text, calls[1]!.values], ["select public.community_topics($1,$2,$3,$4) as payload", ["OWNER", ownerId, "深", 5]]);
});

it("publishes a draft as it is, or in the Owner's own version", async () => {
  const decide = async (decision: string, body?: unknown) => (await new MvpApiBoundary({ sessions: { resolve: async () => session } }).handle(request(`agent/drafts/${target}/${decision}`, "POST", body))).status;
  for (const body of [undefined, {}, { text: " 改过的一句 " }, { text: "🐾".repeat(4000) }]) assert.equal(await decide("publish", body), 200);
  assert.equal(await decide("discard"), 200);
  assert.deepEqual(decided.map(args => args.slice(1)), [[target, true, undefined], [target, true, undefined], [target, true, "改过的一句"], [target, true, "🐾".repeat(4000)], [target, false, undefined]]);
  for (const bad of [{ text: " " }, { text: "长".repeat(4001) }, { text: 1 }, { text: "x", postId: target }, ["x"], null]) assert.equal(await decide("publish", bad), 400, JSON.stringify(bad)?.slice(0, 40));
  assert.equal(decided.length, 5);
});
