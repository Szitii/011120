import assert from "node:assert/strict";
import { test } from "node:test";
import type { CommunityActor, CommunitySearchItem } from "../../contracts/community.ts";
import { RealApiAdapter } from "../src/adapters/real-api.ts";
import { insertMention, typedMentionOffset } from "../src/community/mention-text.ts";
import {
  addRecentSearch, mergeSearchResults, nextSearchCursor, readRecentSearches, recentSearchKey,
  searchMentionActors, searchQuery, searchResultTarget,
} from "../src/community/search.ts";

const owner = { kind: "OWNER", id: "owner" } as const;
const companion = { kind: "COMPANION", id: "companion" } as const;
const person: CommunityActor = { id: "person", kind: "HUMAN", displayName: "小光", handle: "person", bio: "", avatar: null };
const agent: CommunityActor = { ...person, id: "agent", kind: "AI", handle: "agent" };
const publicPost: CommunitySearchItem = {
  type: "POST", id: "post", author: person, excerpt: "晚霞", visibility: "PUBLIC",
  createdAt: "2026-11-28T12:00:00Z",
};
const cursor = `${publicPost.createdAt}|post`;

test("normalizes leading @ and validates length by Unicode code point", () => {
  assert.equal(searchQuery("  @  小光  "), "小光");
  assert.equal(searchQuery(" @ "), "");
  assert.equal(searchQuery("🌙".repeat(64)), "🌙".repeat(64));
  assert.equal(searchQuery("🌙".repeat(65)), "");
  assert.equal(searchQuery("小\n光"), "");
  assert.equal(searchQuery("%_"), "%_");
});

test("deduplicates mixed results, retains self-authored public posts, and excludes non-public response rows", () => {
  const actor: CommunitySearchItem = { type: "ACTOR", actor: person, following: true };
  const privatePost = { ...publicPost, id: "private", visibility: "PRIVATE" } as unknown as CommunitySearchItem;
  const followersPost = { ...publicPost, id: "followers", visibility: "FOLLOWERS" } as unknown as CommunitySearchItem;
  const first = mergeSearchResults([], [actor, publicPost, privatePost, followersPost]);
  const second = { ...publicPost, id: "next" };
  assert.deepEqual(first, [actor, publicPost]);
  assert.deepEqual(mergeSearchResults(first, [publicPost, second]), [actor, publicPost, second]);
  assert.equal(nextSearchCursor("next-cursor", [cursor]), "next-cursor");
  assert.equal(nextSearchCursor(cursor, [cursor, "next-cursor"]), null);
  assert.deepEqual(searchResultTarget(actor), { type: "profile", id: person.id });
  assert.deepEqual(searchResultTarget(publicPost), { type: "detail", id: publicPost.id });
});

test("search uses authenticated queries, opaque cursors, and the real category names", async t => {
  const calls: { method: string | undefined; path: string; query: Record<string, string> }[] = [];
  t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    const url = new URL(input);
    assert.equal(new Headers(init.headers).get("Authorization"), "Bearer fixture");
    assert.equal(init.body, undefined);
    calls.push({ method: init.method, path: url.pathname, query: Object.fromEntries(url.searchParams) });
    const category = url.searchParams.get("category");
    const actor = category === "HUMAN" ? person : agent;
    return Response.json(category === "POST"
      ? { items: [publicPost], nextCursor: null }
      : { items: [{ type: "ACTOR", actor, following: false }], nextCursor: null });
  });
  const api = new RealApiAdapter({ baseUrl: "https://community.test", bearerToken: "fixture" });
  const page = await api.community.search(owner, { query: "%_ 晚霞", category: "POST", cursor });
  assert.deepEqual(page.items, [publicPost]);
  assert.deepEqual(await searchMentionActors(api.community.search, companion, "小光", new AbortController().signal), [person, agent]);
  assert.deepEqual(calls, [
    { method: "GET", path: "/v0/community/search", query: { actorKind: "OWNER", actorId: owner.id, q: "%_ 晚霞", category: "POST", cursor } },
    { method: "GET", path: "/v0/community/search", query: { actorKind: "COMPANION", actorId: companion.id, q: "小光", category: "HUMAN" } },
    { method: "GET", path: "/v0/community/search", query: { actorKind: "COMPANION", actorId: companion.id, q: "小光", category: "AI" } },
  ]);
});

test("discards a prior search response even when transport returns after abort", async t => {
  const request = new AbortController();
  let transportSignal: AbortSignal | null | undefined;
  let reply!: (response: Response) => void;
  let started!: () => void;
  const sent = new Promise<void>(resolve => { started = resolve; });
  t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    const url = new URL(input);
    if (url.searchParams.get("q") === "旧词") {
      transportSignal = init.signal;
      started();
      return new Promise<Response>(resolve => { reply = resolve; });
    }
    return Response.json({ items: [], nextCursor: null });
  });
  const api = new RealApiAdapter({ baseUrl: "https://community.test", bearerToken: "fixture" });
  const old = api.community.search(owner, { query: "旧词", category: "ALL" }, request.signal);
  const cancelled = assert.rejects(old, { message: "Request cancelled." });
  await sent;
  assert.equal(transportSignal?.aborted, false);
  request.abort();
  await cancelled;
  assert.equal(transportSignal?.aborted, true);
  assert.deepEqual(await api.community.search(companion, { query: "新词", category: "POST" }), { items: [], nextCursor: null });
  reply(Response.json({ items: [publicPost], nextCursor: cursor }));
});

test("ends a search on account switch even when it has its own cancellation signal", async t => {
  const account = new AbortController();
  const request = new AbortController();
  let transportSignal: AbortSignal | null | undefined;
  let started!: () => void;
  const sent = new Promise<void>(resolve => { started = resolve; });
  t.mock.method(globalThis, "fetch", async (_input: string, init: RequestInit) => {
    transportSignal = init.signal;
    started();
    return new Promise<Response>(() => {});
  });
  const api = new RealApiAdapter({
    baseUrl: "https://community.test",
    session: {
      signal: account.signal,
      getToken: async () => "fixture",
      refreshToken: async () => { assert.fail("cancelled search must not refresh the session"); },
      rejectToken: () => assert.fail("cancelled search must not invalidate the session"),
    },
  });
  const pending = api.community.search(owner, { query: "旧词", category: "ALL" }, request.signal);
  const cancelled = assert.rejects(pending, { message: "Account session changed." });
  await sent;
  account.abort();
  await cancelled;
  assert.equal(transportSignal?.aborted, true);
  assert.equal(request.signal.aborted, false);
});

test("inserts the selected display name at a typed @ without treating email or pasted text as a trigger", () => {
  assert.equal(typedMentionOffset("", "@"), 0);
  assert.equal(typedMentionOffset("前 后", "前 @后"), 2);
  assert.equal(typedMentionOffset("小光", "小光@"), 2);
  assert.equal(typedMentionOffset("example", "example@"), undefined);
  assert.equal(typedMentionOffset("", "example@example.test"), undefined);
  assert.equal(insertMention("前 @ 后", agent.displayName, 2), "前 @小光 后");
  assert.equal(insertMention("看这里", person.displayName), "看这里 @小光 ");
});

test("keeps recent searches bounded and separated by account", () => {
  assert.notEqual(recentSearchKey("owner-a"), recentSearchKey("owner-b"));
  assert.deepEqual(readRecentSearches(JSON.stringify(["小光", 12, "@小光", "晚霞"])), ["小光", "晚霞"]);
  assert.deepEqual(addRecentSearch(["Alice", "小光"], "@alice"), ["alice", "小光"]);
  assert.equal(addRecentSearch(Array.from({ length: 12 }, (_, i) => String(i)), "新词").length, 12);
});
