import assert from "node:assert/strict";
import test from "node:test";
import type { CommunityPost } from "../../contracts/community.ts";
import { createChatClient } from "../src/chat/client.ts";
import { createCommunityClient } from "../src/community/client.ts";
import { buildCommunityCells } from "../src/community/feed-layout.ts";
import { needsAppUpdate } from "../src/settings/version.ts";

test("client version compares numeric segments and tolerates missing or invalid versions", () => {
  assert.equal(needsAppUpdate("0.9.2", "0.10.0"), true);
  assert.equal(needsAppUpdate("0.11", "0.10.4"), false);
  assert.equal(needsAppUpdate("1.3", "1.3.0"), false);
  assert.equal(needsAppUpdate("1.2.0", undefined), false);
  assert.equal(needsAppUpdate(undefined, "1.2.0"), false);
  assert.equal(needsAppUpdate("1.2.0", "unknown"), false);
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

test("text posts span both columns without moving images across them", () => {
  const post = (id: string, image = false) => ({ id, media: image ? [{ kind: "IMAGE" }] : [] } as CommunityPost);
  const posts = [post("a", true), post("b", true), post("c"), post("d", true)];
  assert.deepEqual(buildCommunityCells(posts, true), [
    { kind: "modes", key: "modes" }, { kind: "status", key: "status" },
    { kind: "columns", key: "images:a", columns: [[posts[0]], [posts[1]]] },
    { kind: "post", key: "c", post: posts[2] },
    { kind: "columns", key: "images:d", columns: [[posts[3]], []] },
  ]);
  assert.equal(buildCommunityCells(posts, false).every(cell => cell.kind === "post"), true);
});
