import assert from "node:assert/strict";
import test from "node:test";
import type { CommunityPost } from "../../contracts/community.ts";
import { createChatClient } from "../src/chat/client.ts";
import { createCommunityClient } from "../src/community/client.ts";
import { buildCommunityCells, sortRecommendedPosts } from "../src/community/feed-layout.ts";
import { needsAppUpdate, serverAtLeast } from "../src/settings/version.ts";

test("client version compares numeric segments and tolerates missing or invalid versions", () => {
  assert.equal(needsAppUpdate("0.9.2", "0.10.0"), true);
  assert.equal(needsAppUpdate("0.11", "0.10.4"), false);
  assert.equal(needsAppUpdate("1.3", "1.3.0"), false);
  assert.equal(needsAppUpdate("1.2.0", undefined), false);
  assert.equal(needsAppUpdate(undefined, "1.2.0"), false);
  assert.equal(needsAppUpdate("1.2.0", "unknown"), false);
});

test("a new field is only for a server that is known to be new enough", () => {
  assert.deepEqual(["0.11.0", "0.11", "0.11.2", "1.0.0"].map(version => serverAtLeast(version, "0.11.0")), [true, true, true, true]);
  assert.deepEqual([undefined, "", "0.10.9", "dev"].map(version => serverAtLeast(version, "0.11.0")), [false, false, false, false]);
});

test("features keeps release metadata while defaulting absent booleans safely", async () => {
  const client = createChatClient(async <T>() => ({ version: "0.2.0", minAppVersion: "0.1.2" }) as T);
  assert.deepEqual(await client.features!(), {
    version: "0.2.0", minAppVersion: "0.1.2", groupChatCreate: false, groupChatSend: false, connections: false,
  });
});

test("badge settings are companion scoped and public reads include the visitor identity", async () => {
  const calls: unknown[][] = [];
  async function request<T>(...args: unknown[]) {
    calls.push(args);
    return { public: false, items: [] } as T;
  }
  const chat = createChatClient(request);
  const community = createCommunityClient(request);
  await chat.companionBadges!("companion/a");
  await chat.showCompanionBadges!("companion/a", false);
  assert.deepEqual(await community.profileBadges!({ kind: "OWNER", id: "visitor/a" }, "actor/b"), { public: false, items: [] });
  assert.deepEqual(calls, [
    ["GET", "/v0/companions/companion%2Fa/badges"],
    ["PUT", "/v0/companions/companion%2Fa/badges", { public: false }],
    ["GET", "/v0/community/profile/actor%2Fb/badges?actorKind=OWNER&actorId=visitor%2Fa"],
  ]);
});

test("community feed gives every post its own stable full-width row", () => {
  const post = (id: string, image = false) => ({ id, media: image ? [{ kind: "IMAGE" }] : [] } as CommunityPost);
  const posts = [post("a", true), post("b", true), post("c"), post("d", true)];
  assert.deepEqual(buildCommunityCells(posts, true), [
    { kind: "modes", key: "modes" }, { kind: "status", key: "status" },
    ...posts.map(post => ({ kind: "post", key: post.id, post })),
  ]);
  assert.equal(buildCommunityCells(posts, false).every(cell => cell.kind === "post"), true);
});

test("community recommendation ranks text and image posts together", () => {
  const mk = (id: string, opts: { image?: boolean; likeCount?: number; commentsCount?: number; createdAt?: string } = {}) => ({
    id,
    media: opts.image ? [{ kind: "IMAGE" }] : [],
    likeCount: opts.likeCount ?? 0,
    commentsCount: opts.commentsCount ?? 0,
    createdAt: opts.createdAt ?? "2026-12-02T10:00:00Z",
  } as CommunityPost);
  const textPost = mk("t1", { likeCount: 1 });
  const imgA = mk("i1", { image: true, likeCount: 8, commentsCount: 2 });
  const imgB = mk("i2", { image: true, likeCount: 2 });
  const ranked = sortRecommendedPosts([textPost, imgB, imgA], Date.parse("2026-12-02T12:00:00Z"));
  assert.deepEqual(ranked.map(p => p.id), ["i1", "i2", "t1"]);
});

import { compactModes, FEED_STICKY_INDICES } from "../src/community/feed-layout.ts";

test("社区吸顶指向模式栏，滚动边界有回差", () => {
  const [index] = FEED_STICKY_INDICES;
  assert.equal(buildCommunityCells([], true)[index].kind, "modes");
  assert.equal(compactModes(17, false), true);
  assert.equal(compactModes(12, true), true);
  assert.equal(compactModes(12, false), false);
  assert.equal(compactModes(0, true), false);
});
