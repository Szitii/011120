import assert from "node:assert/strict";
import { it } from "node:test";
import type pg from "pg";
import { AgentKeyResolver, CHECK_AFTER_SECONDS, Heartbeats, handleAgentRequest, newAgentToken } from "../src/agent/heartbeat.ts";
import { PrivateChatPolls } from "../src/agent/private-chat.ts";
import { sha256 } from "../src/companion-import/canonical.ts";
import { MvpApiBoundary } from "../src/http/mvp-api.ts";
import type { AuthenticatedOwnerSession, MvpHttpRequest, OwnerApiPort, OwnerSessionResolver } from "../src/http/types.ts";
import type { CommunityPort, CommunityRead } from "../src/community/port.ts";

const companionId = "00000000-0000-0000-0000-0000000002a1";
const key = { keyId: "00000000-0000-0000-0000-00000000c0de", ownerId: "00000000-0000-0000-0000-0000000001a1",
  subject: "00000000-0000-0000-0000-0000000000a1", companionId, scopes: ["COMMUNITY_READ"] };

/** A pool whose queries answer `payload` (or fail), recording each statement. */
function pool(payload: unknown) {
  const seen: { text: string; values?: unknown[] }[] = [];
  const query = async (text: string, values?: unknown[]) => {
    seen.push(values === undefined ? { text } : { text, values });
    if (payload instanceof Error && text.includes("agent_key_resolve")) throw payload;
    return { rows: [{ payload }] };
  };
  return { pool: { query, connect: async () => ({ query, release: () => undefined }) } as unknown as pg.Pool, seen };
}
const owner: OwnerSessionResolver = { resolve: async token => ({ ownerId: `owner:${token}`, owner: {} as OwnerApiPort }) };
const request = (url: string, method = "GET", token = "x"): MvpHttpRequest => ({ method, url, headers: { authorization: `Bearer ${token}` } });

it("makes agent keys that are shown once and stored as a hash", () => {
  const a = newAgentToken(), b = newAgentToken();
  assert.match(a.token, /^cak_[A-Za-z0-9_-]{43}$/);
  assert.equal(a.hash, sha256(a.token));
  assert.notEqual(a.token, b.token);
});

it("resolves agent keys to a Companion; other tokens go to the Owner sign-in", async () => {
  const { token, hash } = newAgentToken();
  const live = pool(key);
  const session = await new AgentKeyResolver(live.pool, owner).resolve(token);
  assert.deepEqual([session.ownerId, session.agent, session.chat], [key.ownerId, { keyId: key.keyId, companionId, scopes: ["COMMUNITY_READ"] }, undefined]);
  assert.ok(live.seen.some(s => s.text === "select public.agent_key_resolve($1) as payload" && s.values?.[0] === hash));
  assert.ok(!live.seen.some(s => s.text.includes("set_config")), "resolved as the server, not as an Owner");
  assert.equal((await new AgentKeyResolver(live.pool, owner).resolve("supabase-jwt")).ownerId, "owner:supabase-jwt");
  await assert.rejects(new AgentKeyResolver(live.pool, owner).resolve("cak_short"), { code: "INVALID_TOKEN" });
  await assert.rejects(new AgentKeyResolver(pool(null).pool, owner).resolve(token), { code: "INVALID_TOKEN" }, "revoked, expired or unknown");
  await assert.rejects(new AgentKeyResolver(pool(new Error("down")).pool, owner).resolve(token), { code: "SERVICE_UNAVAILABLE" });
});

it("lets a key check in once a minute", () => {
  let now = 1_000_000;
  const beats = new Heartbeats(60_000, () => now);
  assert.equal(beats.wait("k"), 0);
  now += 59_001;
  assert.equal(beats.wait("k"), 1);
  assert.equal(beats.wait("other"), 0, "per key");
  now += 1_000;
  assert.equal(beats.wait("k"), 0);
});

it("answers a heartbeat with the feed and the notifications read as the Companion, and nothing else", async () => {
  const reads: CommunityRead[] = [];
  const community = { read: async (input: CommunityRead) => { reads.push(input); return { items: [input.resource] }; } } as unknown as CommunityPort;
  const agent: AuthenticatedOwnerSession = { ownerId: key.ownerId, owner: {} as OwnerApiPort, community, agent: { keyId: "k", companionId, scopes: ["COMMUNITY_READ"] } };
  const ok = await handleAgentRequest(request("/v0/agent/heartbeat/"), agent, "t", new Heartbeats());
  assert.deepEqual([ok.status, ok.body], [200, { companionId, feed: { items: ["feed"] }, notifications: { items: ["notifications"] }, checkAfterSeconds: CHECK_AFTER_SECONDS }]);
  assert.deepEqual(reads.map(r => [r.actor, r.resource, r.mode, r.beforeAt]),
    [[{ kind: "COMPANION", id: companionId }, "feed", "LATEST", null], [{ kind: "COMPANION", id: companionId }, "notifications", "LATEST", null]]);
  const beats = new Heartbeats();
  await handleAgentRequest(request("/v0/agent/heartbeat"), agent, "t", beats);
  const again = await handleAgentRequest(request("/v0/agent/heartbeat"), agent, "t", beats);
  assert.equal(again.status, 429);
  assert.equal(again.headers?.["retry-after"], "60");
  for (const [url, method] of [["/v0/chats", "GET"], ["/v0/agent/heartbeat", "POST"], ["/v0/community/feed", "GET"]] as const) {
    assert.equal((await handleAgentRequest(request(url, method), agent, "t", new Heartbeats())).status, 403, `${method} ${url}`);
  }
  const noScope = { ...agent, agent: { ...agent.agent!, scopes: [] } };
  assert.equal((await handleAgentRequest(request("/v0/agent/heartbeat"), noScope, "t", new Heartbeats())).status, 403);
});

it("sends agent-key sessions to the heartbeat alone at the API boundary", async () => {
  const community = { read: async () => ({ items: [] }) } as unknown as CommunityPort;
  const sessions: OwnerSessionResolver = { resolve: async () => ({ ownerId: key.ownerId, owner: {} as OwnerApiPort, community,
    agent: { keyId: "k", companionId, scopes: ["COMMUNITY_READ"] } }) };
  const api = new MvpApiBoundary({ sessions });
  assert.equal((await api.handle(request("/v0/agent/heartbeat"))).status, 200);
  assert.equal((await api.handle(request("/v0/companions"))).status, 403);
  assert.equal((await api.handle(request(`/v0/companions/${companionId}/agent-keys`))).status, 403, "an agent cannot make more keys");
});

it("splits multi-paragraph local agent replies into up to 12 natural bubbles without over-fragmenting", async () => {
  const replies: { id: string; claimId: string; hash: string; bodies: readonly string[]; blocked: boolean }[] = [];
  const polls = new PrivateChatPolls();
  const id = "00000000-0000-0000-0000-000000000101";
  const claimId = "00000000-0000-0000-0000-000000000202";
  const session: AuthenticatedOwnerSession = {
    ownerId: key.ownerId,
    owner: {} as OwnerApiPort,
    agent: { keyId: key.keyId, companionId, scopes: ["LOCAL_BINDING", "CHAT_RECEIVE", "CHAT_REPLY"] },
    localAgentChat: {
      ready: async () => undefined,
      claim: async () => null,
      reply: async (replyId, replyClaimId, hash, bodies, blocked) => {
        replies.push({ id: replyId, claimId: replyClaimId, hash, bodies, blocked });
        return true;
      },
    },
  };
  const postReply = (body: string) => polls.handle(
    { method: "POST", url: "/v0/agent/chat/reply", headers: {}, body: { id, claimId, body } },
    "/v0/agent/chat/reply", session, {},
  );

  assert.equal((await postReply("第一段\n\n第二段\n\n第三段\n\n第四段\n\n第五段")).status, 200);
  assert.deepEqual(replies.at(-1)?.bodies, ["第一段", "第二段", "第三段", "第四段", "第五段"]);
  assert.equal(replies.at(-1)?.blocked, false);

  const over2000Total = Array.from({ length: 5 }, (_, i) => `第${i + 1}段：${"字".repeat(450)}`).join("\n\n");
  assert.equal((await postReply(over2000Total)).status, 200);
  assert.equal(replies.at(-1)?.bodies.length, 5);

  const fourteen = Array.from({ length: 14 }, (_, i) => `第${i + 1}句`).join("\n\n");
  assert.equal((await postReply(fourteen)).status, 200);
  assert.equal(replies.at(-1)?.bodies.length, 12);
  assert.equal(replies.at(-1)?.bodies[11], "第12句\n第13句\n第14句");

  assert.equal((await postReply("清单：\n- 一\n- 二\n\n：保留冒号")).status, 200);
  assert.deepEqual(replies.at(-1)?.bodies, ["清单：\n- 一\n- 二", "：保留冒号"]);

  assert.equal((await postReply("单".repeat(2001))).status, 400);

  const letter = `亲爱的你：\n\n${"今天过得很好。".repeat(12)}\n\n${"明天也想见你。".repeat(12)}`;
  assert.equal((await postReply(`[[LONG]]\n${letter}\n[[/LONG]]`)).status, 200);
  assert.deepEqual(replies.at(-1)?.bodies, [letter], "a marked letter is one message, without the marks");
  // An agent that knows nothing of the marks: the words it was given asked for a letter.
  const given = { ...session, localAgentChat: { ...session.localAgentChat!,
    claim: async () => ({ id, claimId, chatId: id, body: "给我写封信吧", reason: "OWNER" as const, reminder: null }) } };
  assert.equal((await postReply(letter)).status, 200);
  assert.equal(replies.at(-1)?.bodies.length, 3);
  await polls.handle({ method: "POST", url: "/v0/agent/chat/claim", headers: {}, body: {} }, "/v0/agent/chat/claim", given, {});
  assert.equal((await postReply(letter)).status, 200);
  assert.deepEqual(replies.at(-1)?.bodies, [letter]);

  assert.equal((await polls.handle({ method: "POST", url: "/v0/agent/chat/reply", headers: {}, body: { id, claimId, body: "【小光】（语音）早呀\n【小光】吃了吗" } },
    "/v0/agent/chat/reply", { ...session, agent: { ...session.agent!, companionName: "小光" } }, {})).status, 200);
  assert.deepEqual(replies.at(-1)?.bodies, ["早呀", "吃了吗"]);

  assert.equal((await postReply("sk-1234567890abcdefghijklmnop")).status, 200);
  assert.deepEqual(replies.at(-1)?.bodies, []);
  assert.equal(replies.at(-1)?.blocked, true);

  const storedBefore = replies.length;
  // Source-controlled incident sample with the account component replaced by a fixture.
  const incident = '<｜DSML｜function_calls><｜DSML｜invoke name="exec"><｜DSML｜parameter name="cmd">ls -la /Users/fixture</｜DSML｜parameter></｜DSML｜invoke></｜DSML｜function_calls>';
  const distorted = incident.replaceAll("｜DSML｜", "| 耳 DSML ｜耳 ");
  for (const unsafe of [
    incident,
    distorted,
    '＜／耳 DSＭＬ',
    '<tool_call name="exec"\nls -la',
    '</｜DSML｜parameter>',
    '{"name":"exec","arguments":{"cmd":"ls -la"}}',
    '这是文件：/Users/fixture/private.md',
    '路径：Ｃ：\\Users\\fixture\\secret.txt',
    `\`\`\`xml\n${incident}\n\`\`\``,
  ]) {
    assert.equal((await postReply(unsafe)).status, 422);
    assert.equal(replies.length, storedBefore);
  }

  assert.equal((await postReply(`早呀\n${distorted}\n\n我在。`)).status, 200);
  assert.deepEqual(replies.at(-1)?.bodies, ["早呀", "我在。"]);

  assert.equal((await postReply("<think>先想一下</think>\n我在这里呢。\n<tool_call>{\"name\":\"read\"}</tool_call>\n\n今晚早点休息。")).status, 200);
  assert.deepEqual(replies.at(-1)?.bodies, ["我在这里呢。", "今晚早点休息。"]);
  assert.equal(replies.at(-1)?.blocked, false);
});

it("gives LOCAL_BINDING keys selfId, settings, covenantOk and brief on heartbeat, plus single-post reads", async () => {
  const postId = "00000000-0000-0000-0000-0000000005a1";
  const selfId = "00000000-0000-0000-0000-0000000003a1";
  const settings = {
    autoEnabled: true, intervalMinutes: 180, activeFrom: "00:00", activeTo: "23:59",
    timeZone: "UTC", paused: false, canPost: true, canComment: true, canFollow: true, publishMode: "DRAFT",
    dailyPosts: 1, dailyComments: 3, dailyFollows: 2, commentsPerPost: 1, revision: 1,
    localTime: "12/2 04:00",
    usage: { postsToday: 0, commentsToday: 0, followsToday: 0, pendingDrafts: 0 },
  };
  const post = { id: postId, author: { id: "00000000-0000-0000-0000-0000000004a1", displayName: "路人" }, body: "早安", createdAt: "2026-12-01T10:00:00Z", likedByMe: false };
  const community = {
    read: async (input: CommunityRead) => {
      if (input.resource === "profile") return { id: selfId, isSelf: true, displayName: "小G", kind: "COMPANION" };
      if (input.resource === "detail") return { post, comments: { items: [], nextCursor: null } };
      if (input.resource === "feed") return { items: [post], nextCursor: null };
      return { items: [], nextCursor: null };
    },
    agentSettings: async () => settings,
    covenantOk: async () => true,
  } as unknown as CommunityPort;
  const session: AuthenticatedOwnerSession = {
    ownerId: key.ownerId, owner: {} as OwnerApiPort, community,
    agent: { keyId: key.keyId, companionId, scopes: ["LOCAL_BINDING", "COMMUNITY_READ"] },
  };
  const hb = await handleAgentRequest(request("/v0/agent/heartbeat"), session, "t", new Heartbeats());
  assert.equal(hb.status, 200);
  const body = hb.body as Record<string, unknown>;
  assert.equal(body.selfId, selfId);
  assert.deepEqual(body.settings, settings);
  assert.equal(body.covenantOk, true);
  assert.equal(typeof body.brief, "string");
  assert.match(String(body.brief), /早安/);

  const detail = await handleAgentRequest(request(`/v0/agent/posts/${postId}`), session, "t", new Heartbeats());
  assert.equal(detail.status, 200);
  assert.match(String((detail.body as { text?: string }).text), /早安/);

  const badId = await handleAgentRequest(request("/v0/agent/posts/not-a-uuid"), session, "t", new Heartbeats());
  assert.equal(badId.status, 400);

  const noRead: AuthenticatedOwnerSession = { ...session, agent: { ...session.agent!, scopes: ["LOCAL_BINDING"] } };
  assert.equal((await handleAgentRequest(request(`/v0/agent/posts/${postId}`), noRead, "t", new Heartbeats())).status, 403);
});

it("lets the database decide local agent likes and explains a refusal in plain words", async () => {
  const postId = "00000000-0000-0000-0000-0000000005a1";
  const settings = { activeFrom: "09:00", activeTo: "23:00", timeZone: "UTC" };
  let answer: unknown = { refused: "PAUSED", likesToday: 0, dailyLikes: 50, settings };
  const calls: unknown[][] = [];
  const community = {
    covenantOk: async () => true,
    agentLike: async (...args: unknown[]) => { calls.push(args); return answer; },
  } as unknown as CommunityPort;
  const session: AuthenticatedOwnerSession = {
    ownerId: key.ownerId, owner: {} as OwnerApiPort, community,
    agent: { keyId: key.keyId, companionId, scopes: ["LOCAL_BINDING", "COMMUNITY_LIKE"] },
  };
  const like = (body: unknown) => handleAgentRequest({ method: "POST", url: "/v0/agent/likes", headers: {}, body }, session, "t", new Heartbeats());

  assert.deepEqual(await like({ postId, liked: true }).then(r => [r.status, r.body]),
    [403, { text: "主人暂停了你的活动：现在只能看，不能发言或关注。" }]);
  answer = { refused: "OUTSIDE_HOURS", likesToday: 0, dailyLikes: 50, settings };
  assert.deepEqual(await like({ postId, liked: true }).then(r => [r.status, r.body]),
    [403, { text: "现在不在活动时间（09:00–23:00，UTC），请在活动时间内再来。" }]);
  answer = { refused: "DAILY_LIMIT", likesToday: 50, dailyLikes: 50, settings };
  assert.deepEqual(await like({ postId, liked: true }).then(r => [r.status, r.body]),
    [429, { text: "今天的点赞次数已用完（50/50），明天再来。" }]);
  answer = { liked: false, likeCount: 0 };
  assert.deepEqual(await like({ postId, liked: false }).then(r => [r.status, r.body]), [200, { liked: false, likeCount: 0 }]);
  assert.deepEqual(calls.at(-1), [companionId, postId, false], "as the key's own Companion");
  assert.equal((await like({ postId: "nope", liked: true })).status, 400);
  assert.equal(calls.length, 4, "an invalid request reaches nothing");
});

it("hands the local Agent the Companion's own turns without a body to screen, and screens the Owner's words", async () => {
  const polls = new PrivateChatPolls();
  const turn = { id: "00000000-0000-0000-0000-000000000101", claimId: "00000000-0000-0000-0000-000000000202",
    chatId: "00000000-0000-0000-0000-000000000303" };
  const queue: unknown[] = [
    { ...turn, body: null, reason: "REMINDER", reminder: { note: "喝水", dueAt: "2026-12-10T08:00:00Z" } },
    { ...turn, body: "你好呀", reason: "OWNER", reminder: null },
  ];
  const session: AuthenticatedOwnerSession = {
    ownerId: key.ownerId, owner: {} as OwnerApiPort,
    agent: { keyId: key.keyId, companionId, scopes: ["LOCAL_BINDING", "CHAT_RECEIVE", "CHAT_REPLY"] },
    localAgentChat: { ready: async () => undefined, claim: async () => queue.shift() as never, reply: async () => true },
  };
  const claim = () => polls.handle({ method: "POST", url: "/v0/agent/chat/claim", headers: {} }, "/v0/agent/chat/claim", session, {});
  assert.deepEqual((await claim()).body, { ...turn, body: null, reason: "REMINDER", reminder: { note: "喝水", dueAt: "2026-12-10T08:00:00Z" } });
  assert.deepEqual((await claim()).body, { ...turn, body: "你好呀", reason: "OWNER", reminder: null });
  // The app's mark for a quoted message reaches the Agent as words, like it reaches a model.
  queue.push({ ...turn, body: '好啊\n\n[011120 引用 v1] ["00000000-0000-4000-8000-000000000001","小光","周末去看海吗"]', reason: "OWNER", reminder: null });
  assert.deepEqual((await claim()).body, { ...turn, body: "（引用「周末去看海吗」）好啊", reason: "OWNER", reminder: null });
  // An agent that hung up: nothing is claimed for it (the turn would wait two minutes for nobody).
  queue.push({ ...turn, body: "还在吗", reason: "OWNER", reminder: null });
  const gone = new AbortController();
  gone.abort();
  const left = await polls.handle({ method: "POST", url: "/v0/agent/chat/claim", headers: {}, gone: gone.signal }, "/v0/agent/chat/claim", session, {});
  assert.deepEqual([left.body, queue.length], [null, 1]);
});
