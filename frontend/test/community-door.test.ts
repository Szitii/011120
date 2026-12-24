import assert from "node:assert/strict";
import test from "node:test";
import type { AgentKey } from "../src/chat/client.ts";
import { activityNotes, doorApps, doorGuide, doorKeys, hasCommunityDoor } from "../src/chat/community-door.ts";

const token = `cak_${"aB3_-".repeat(8)}xyz`;

test("the address carries the key only for apps that take nothing but an address", () => {
  const api = "https://api.example.test/base/";
  assert.equal(doorGuide("claude", api, token)!.copy, `https://api.example.test/base/mcp/k/${token}`);
  assert.equal(doorGuide("chatgpt", api, token)!.copy, `https://api.example.test/base/mcp/k/${token}`);
  assert.equal(doorGuide("claude-code", api, token)!.copy,
    `claude mcp add --transport http community https://api.example.test/base/mcp --header "Authorization: Bearer ${token}"`);
  for (const { key } of doorApps) assert.ok(!doorGuide(key, api, token)!.steps.join().includes(token), "steps never repeat the key");
});

test("a server at home works for Claude Code only, and nothing unsafe reaches a shell command", () => {
  assert.match(doorGuide("claude-code", "http://127.0.0.1:8790", token)!.copy, /http:\/\/127\.0\.0\.1:8790\/mcp /);
  assert.equal(doorGuide("claude", "http://127.0.0.1:8790", token), undefined);
  for (const api of [undefined, "", "http://api.example.test", "https://a.test/?x=1", "https://a.test';rm -rf ~'"]) {
    assert.equal(doorGuide("claude-code", api, token), undefined, String(api));
  }
  assert.equal(doorGuide("claude-code", "https://a.test", 'x" ; rm'), undefined);
});

test("only this companion's community keys belong to the door, dead ones included until revoked", () => {
  const key = { id: "1", name: "x", companionId: "a", active: true, createdAt: "", expiresAt: "", lastUsedAt: null, scopes: ["COMMUNITY_READ"] } as AgentKey;
  assert.deepEqual(doorKeys([key, { ...key, id: "2", active: false }, { ...key, id: "3", revoked: true }, { ...key, id: "4", companionId: "b" },
    { ...key, id: "5", scopes: ["LOCAL_BINDING", "COMMUNITY_READ"] }], "a").map(item => item.id), ["1", "2"]);
});

test("the activity settings that would stop TA are named, but only for what the key allows", () => {
  const settings = { paused: false, canPost: false, canComment: true, publishMode: "DRAFT", activeFrom: "09:00", activeTo: "23:00" } as const;
  const both = ["COMMUNITY_DRAFT", "COMMUNITY_COMMENT"] as const;
  assert.deepEqual(activityNotes(settings, both).closed, ["「发帖」现在关着，TA 还发不了动态。"]);
  assert.deepEqual(activityNotes(settings, ["COMMUNITY_COMMENT"]).closed, []);
  assert.equal(activityNotes({ ...settings, paused: true, canComment: false }, both).closed.length, 3);
  assert.match(activityNotes(settings, both).how, /草稿箱.*09:00–23:00/);
  assert.equal(activityNotes({ ...settings, publishMode: "DIRECT", activeTo: "09:00" }, both).how, "TA 写的动态和评论会直接公开。");
});

test("servers before 0.10.0 have no door", () => {
  assert.deepEqual([undefined, "0.9.0", "0.10.0", "1.0"].map(hasCommunityDoor), [false, false, true, true]);
});
