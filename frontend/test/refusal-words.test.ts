import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiProblemError, commentLikeErrorMessage, commonRefusal, communityWriteMessage, isRateLimited, reactionErrorMessage, safeClientMessage } from "../src/api/errors.ts";
import { RealApiAdapter } from "../src/adapters/real-api.ts";
import { forwardFailure } from "../src/chat/forwarding.ts";
import { COMMUNITY_SUSPENDED, communitySuspended } from "../src/community/social-display.ts";
import { poll } from "../src/state/polling.ts";

const problem = (status: number, code: string, retryAfterMs?: number) =>
  new ApiProblemError(status, code, "X", "X", "trace", undefined, undefined, retryAfterMs);

test("a rate limit says how long to wait, in every place that words errors", () => {
  assert.equal(safeClientMessage(problem(429, "RATE_LIMITED", 12_400)).title, "操作太快了，请等 13 秒再试。");
  assert.equal(safeClientMessage(problem(429, "RATE_LIMITED", 61_000)).title, "操作太快了，请等 2 分钟再试。");
  assert.equal(safeClientMessage(problem(429, "RATE_LIMITED", 7_200_000)).title, "操作太快了，请等 2 小时再试。");
  const plain = "操作太快了，请稍等一会儿再试。";
  const limited = problem(429, "RATE_LIMITED");
  assert.deepEqual(safeClientMessage(limited), { title: plain, retry: true });
  assert.equal(communityWriteMessage(limited, "OWNER", "发帖"), plain);
  assert.equal(reactionErrorMessage(limited, "OWNER", "点赞"), plain);
  assert.equal(commentLikeErrorMessage(limited), plain);
  // Other 429s keep their own words.
  assert.equal(communityWriteMessage(problem(429, "COMMUNITY_LIMIT"), "OWNER", "发帖"), "发帖过于频繁或已达上限，请稍后再试。");
  assert.equal(safeClientMessage(problem(429, "REPORT_LIMIT")).title, "举报次数已达上限，请稍后再试。");
});

test("refused content and closed features are explained instead of a general failure", () => {
  assert.match(communityWriteMessage(problem(400, "CONTENT_NOT_ALLOWED"), "OWNER", "评论"), /违反内容规则.*没有提交/);
  assert.equal(safeClientMessage(problem(400, "CONTENT_NOT_ALLOWED")).retry, false);
  assert.deepEqual(safeClientMessage(problem(403, "FEATURE_OFF")), { title: "这项功能暂未开放。", retry: false });
  assert.equal(commonRefusal(problem(403, "FORBIDDEN")), undefined);
  assert.equal(commonRefusal(new Error("x")), undefined);
  assert.match(commonRefusal(problem(400, "NAME_NOT_ALLOWED"))!.title, /请换一个/);
});

test("a refused picture says so, instead of a general failure of the post", () => {
  for (const status of [400, 403]) {
    const refused = new ApiProblemError(status, "Unauthorized", "INTERNAL", "DO_NOT_RETRY", "storage");
    for (const kind of ["OWNER", "COMPANION"] as const) assert.match(communityWriteMessage(refused, kind, "发帖"), /图片没能上传/);
  }
  assert.doesNotMatch(communityWriteMessage(problem(400, "INVALID_REQUEST"), "OWNER", "发帖"), /图片/);
});

test("a companion made from a real person is told apart from a page that changed", () => {
  assert.deepEqual(safeClientMessage(problem(409, "TWIN_PRIVATE")), { title: "照着真人做的分身只能和你私聊，不能有社区主页。", retry: false });
  assert.deepEqual(safeClientMessage(problem(422, "MEMORY_REFUSED")), { title: "这段话里好像有密码或密钥，去掉后再保存。", retry: false });
  assert.deepEqual(safeClientMessage(problem(409, "REQUEST_CONFLICT")), { title: "内容已变化，请刷新后再试。", retry: true });
});

test("a stopped community account is neither ready nor one that was never opened", () => {
  assert.equal(communitySuspended({ socialReady: false, socialTwinId: "t" }), true);
  assert.equal(communitySuspended({ socialReady: false }), false);
  assert.equal(communitySuspended({ socialReady: true, socialTwinId: "t" }), false);
  assert.match(COMMUNITY_SUSPENDED, /停用.*官方对话/);
});

test("the community's own limits come as 409 INVALID_STATE and are worded as limits; real conflicts are not", () => {
  const limit = problem(409, "INVALID_STATE"), conflict = problem(409, "REQUEST_CONFLICT");
  for (const action of ["发帖", "评论", "关注", "取关"] as const) {
    assert.equal(communityWriteMessage(limit, "OWNER", action), `${action}过于频繁或已达上限，请稍后再试。`);
    assert.equal(communityWriteMessage(conflict, "OWNER", action), "内容已变化，请刷新后再试。");
  }
  assert.match(communityWriteMessage(limit, "COMPANION", "发帖"), /^家机的发帖次数可能已达上限/);
  assert.equal(communityWriteMessage(limit, "OWNER"), "内容已变化，请刷新后再试。");
  for (const action of ["点赞", "收藏"] as const) {
    assert.equal(reactionErrorMessage(limit, "OWNER", action), `${action}过于频繁或已达上限，请稍后再试。`);
    assert.equal(reactionErrorMessage(conflict, "OWNER", action), "内容已变化，请刷新后再试。");
  }
});

test("a forward stopped by the content rules says so, and how far it got", () => {
  const refused = problem(400, "CONTENT_NOT_ALLOWED");
  for (const toPerson of [true, false]) {
    assert.match(forwardFailure(refused, 0, 2, toPerson), /^这段内容违反内容规则/);
    assert.match(forwardFailure(refused, 1, 2, toPerson), /^已确认 1\/2 条。这段内容违反内容规则/);
    assert.match(forwardFailure(problem(429, "RATE_LIMITED", 5_000), 0, 1, toPerson), /请等 5 秒再试/);
  }
  assert.equal(forwardFailure(problem(403, "DM_LIMIT"), 0, 1, true), "发送太频繁了，请稍后再试。");
  assert.equal(forwardFailure(problem(403, "DM_LIMIT"), 1, 2, true), "已确认 1/2 条，重试将从未确认的消息继续。");
  assert.equal(forwardFailure(new Error("offline"), 0, 1, false), "已确认 0/1 条，重试将从未确认的消息继续。");
});

test("the adapter reads retry-after as seconds or a date and leaves it out when hidden or senseless", async t => {
  t.mock.method(Date, "now", () => Date.parse("2026-12-23T00:00:00Z"));
  const headers: (string | undefined)[] = ["7", "Wed, 23 Dec 2026 00:01:00 GMT", undefined, "soon", "-3"];
  const seen: (number | undefined)[] = [];
  const queue = [...headers];
  t.mock.method(globalThis, "fetch", async () => {
    const value = queue.shift();
    return new Response(JSON.stringify({ code: "RATE_LIMITED", messageClass: "RATE_LIMIT", retryHint: "RETRY_AFTER" }),
      { status: 429, headers: value ? { "retry-after": value } : {} });
  });
  const api = new RealApiAdapter({ baseUrl: "https://api.example.invalid", bearerToken: "synthetic" });
  for (const _ of headers) await assert.rejects(api.ownerCompanions(), error => {
    assert.ok(isRateLimited(error));
    seen.push(error.retryAfterMs);
    return true;
  });
  assert.deepEqual(seen, [7_000, 60_000, undefined, undefined, undefined]);
});

test("only a refused read slows the background reads down: a write's own limit does not keep replies away", async t => {
  const clock = t.mock.timers;
  clock.enable({ apis: ["setTimeout", "Date"], now: Date.parse("2030-01-01T00:00:00Z") });
  t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify({ code: "RATE_LIMITED" }),
    { status: 429, headers: { "retry-after": "300" } }));
  const settle = () => new Promise<void>(resolve => setImmediate(resolve));
  const api = new RealApiAdapter({ baseUrl: "https://api.example.invalid", bearerToken: "synthetic" });
  let reads = 0;
  const stop = poll(async () => { reads++; }, 4_000);
  try {
    clock.tick(0);
    await settle();
    await assert.rejects(api.inspectChatLogSpeakers("text"), isRateLimited);
    clock.tick(4_000);
    await settle();
    assert.equal(reads, 2);
    await assert.rejects(api.ownerCompanions(), isRateLimited);
    clock.tick(299_999);
    await settle();
    assert.equal(reads, 2);
    clock.tick(1);
    await settle();
    assert.equal(reads, 3);
  } finally { stop(); }
});
