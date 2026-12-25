import assert from "node:assert/strict";
import { test } from "node:test";
import { RealApiAdapter } from "../src/adapters/real-api.ts";

const viewer = { kind: "OWNER", id: "owner" } as const;

test("pages that ask for the own profile together get one answer; a change in between asks again", async context => {
  let name = "旧名字";
  const asked: string[] = [];
  const waiting: (() => void)[] = [];
  context.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    asked.push(`${init.method} ${path}`);
    if (init.method !== "GET") name = "新名字";
    const profile = { id: "human", displayName: name };
    if (init.method === "GET") await new Promise<void>(resolve => waiting.push(resolve));
    return Response.json(profile);
  });
  const settle = async () => { await new Promise(resolve => setTimeout(resolve)); waiting.splice(0).forEach(answer => answer()); };
  const { community } = new RealApiAdapter({ baseUrl: "https://api.example.test", bearerToken: "test" });

  const together = [community.profile(viewer), community.profile(viewer), community.profile({ kind: "COMPANION", id: "c" }), community.profile(viewer, "other")];
  await settle();
  await Promise.all(together);
  assert.deepEqual(asked, ["GET /v0/community/profile", "GET /v0/community/profile", "GET /v0/community/profile/other"]);

  asked.length = 0;
  const before = community.profile(viewer);
  await new Promise(resolve => setTimeout(resolve));
  await community.follow(viewer, "other", true, "key");
  const after = community.profile(viewer);
  await settle();
  assert.deepEqual([(await before).displayName, (await after).displayName], ["旧名字", "新名字"]);
  assert.deepEqual(asked, ["GET /v0/community/profile", "PUT /v0/community/following/other", "GET /v0/community/profile"]);
});

test("a lost answer is not kept for the next page", async context => {
  let calls = 0;
  context.mock.method(globalThis, "fetch", async () => {
    if (++calls === 1) throw new TypeError("network");
    return Response.json({ id: "human", displayName: "名字" });
  });
  const { community } = new RealApiAdapter({ baseUrl: "https://api.example.test", bearerToken: "test" });
  await assert.rejects(community.profile(viewer));
  assert.equal((await community.profile(viewer)).displayName, "名字");
});
