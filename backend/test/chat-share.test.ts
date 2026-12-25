import assert from "node:assert/strict";
import { it } from "node:test";
import { handleChatRequest } from "../src/http/routes.ts";
import type { ChatClaim, ChatPort, HistoryShare } from "../src/chat/port.ts";
import { PostgresChatAdapter } from "../src/chat/postgres.ts";
import { agentMessages, replyPrompt } from "../src/chat/prompt.ts";
import { splitShare } from "../src/chat/prompt/marks.ts";
import { ChatReplies } from "../src/chat/replies.ts";
import type { ChatModel } from "../src/chat/model.ts";
import type { ReplyTrace } from "../src/chat/trace.ts";
import type { AuthenticatedOwnerSession } from "../src/http/types.ts";
import type { MvpHttpRequest } from "../src/base/http.ts";
import type { OwnerApiPort } from "../src/owner/port.ts";
import { PostgresPersistenceError, type SqlExecutor } from "../src/persistence/postgres/types.ts";

const companion = "00000000-0000-0000-0000-0000000002a1";
const chatId = "00000000-0000-0000-0000-00000000c001";
const post = "00000000-0000-0000-0000-00000000f001";
const comment = "00000000-0000-0000-0000-00000000f002";
const settings = { groupActivity: "NORMAL", companionInteraction: "NORMAL", model: null, revision: 1 } as const;
type Line = ChatClaim["history"][number];
const said = (body: string, share?: HistoryShare, companionId: string | null = null): Line =>
  ({ companionId, body, action: null, mentions: [], sentAt: "2026-12-10T10:00:00Z", ...(share ? { share } : {}) });
const turn = (history: Line[], overrides: Partial<ChatClaim> = {}): ChatClaim => ({
  chatId, replyId: "reply", claimId: "claim", replyTo: "OWNER", optional: false, direct: true,
  companion: { companionId: companion, displayName: "小光", identity: {}, settings },
  members: [{ companionId: companion, displayName: "小光" }], history, ...overrides,
});
const request = (path: string, body: unknown): MvpHttpRequest =>
  ({ method: "POST", url: `/v0/${path}`, headers: { "Content-Type": "application/json", "Idempotency-Key": "stable-share-test-key-1" }, body });

it("routes a message that shares a post or a comment: words optional, malformed shares refused, 404 SHARE_UNAVAILABLE", async () => {
  const sends: unknown[][] = [];
  let refuse: Error | undefined;
  const port = { send: async (...args: unknown[]) => { if (refuse) throw refuse; sends.push(args.filter((_, i) => i !== 3)); return { message: {}, typing: [], replying: true }; } } as unknown as ChatPort;
  const replies = { kick: () => undefined } as unknown as ChatReplies;
  const session: AuthenticatedOwnerSession = { ownerId: "00000000-0000-0000-0000-0000000001a1", owner: {} as OwnerApiPort, chat: port };
  const send = (body: unknown) => handleChatRequest(request(`chats/${chatId}/messages`, body), session, "trace", replies);
  const refused = (body: unknown) => send(body).then(() => "ok", (error: PostgresPersistenceError) => error.code);

  assert.equal((await send({ body: " 你看这个 ", share: { kind: "POST", postId: post.toUpperCase() } }))!.status, 201);
  assert.equal((await send({ share: { kind: "COMMENT", postId: post, commentId: comment } }))!.status, 201);
  assert.equal((await send({ body: " ", share: { kind: "POST", postId: post, commentId: null } }))!.status, 201);
  assert.equal((await send({ body: "没分享", share: null }))!.status, 201);
  assert.deepEqual(sends, [
    [chatId, "你看这个", [], [], { kind: "POST", postId: post }],
    [chatId, "", [], [], { kind: "COMMENT", postId: post, commentId: comment }],
    [chatId, "", [], [], { kind: "POST", postId: post }],
    [chatId, "没分享", [], []],
  ], "a share can go without words; without one, send is called as before");
  sends.length = 0;
  for (const body of [{ share: { kind: "POST", postId: post } , body: 3 }, { body: " ", share: null }, { body: "x", share: "post" }, { body: "x", share: [] },
    { body: "x", share: { kind: "POST" } }, { body: "x", share: { kind: "USER", postId: post } }, { body: "x", share: { kind: "POST", postId: "nope" } },
    { body: "x", share: { kind: "POST", postId: post, commentId: comment } }, { body: "x", share: { kind: "COMMENT", postId: post } },
    { body: "x", share: { kind: "POST", postId: post, extra: 1 } }]) {
    assert.equal(await refused(body), "INVALID_INPUT", JSON.stringify(body));
  }
  assert.equal(sends.length, 0, "nothing refused reaches the database");
  refuse = new PostgresPersistenceError("NOT_FOUND", "shared item not found");
  const gone = await send({ share: { kind: "POST", postId: post } });
  assert.deepEqual([gone!.status, gone!.body], [404, { code: "SHARE_UNAVAILABLE" }]);
  refuse = new PostgresPersistenceError("NOT_FOUND", "chat not found");
  assert.equal(await refused({ share: { kind: "POST", postId: post } }), "NOT_FOUND", "a missing chat is still the ordinary 404");
});

it("passes the share to the database, and shares a post on a reply", async () => {
  const seen: [string, unknown[]][] = [];
  const executor: SqlExecutor = { query: (async (text: string, values: unknown[]) => { seen.push([text, values]); return { rows: [{ payload: { saved: true } }] }; }) as SqlExecutor["query"] };
  const adapter = new PostgresChatAdapter(executor);
  await adapter.send(chatId, "", [], "k".repeat(64), [], { kind: "COMMENT", postId: post, commentId: comment });
  assert.deepEqual(seen.at(-1), ["select public.chat_send($1,$2,$3::uuid[],$4,$5::jsonb,$6::jsonb) as payload",
    [chatId, "", [], "k".repeat(64), null, `{"kind":"COMMENT","postId":"${post}","commentId":"${comment}"}`]]);
  await adapter.send(chatId, "看", [], "k".repeat(64));
  assert.equal(seen.at(-1)![0], "select public.chat_send($1,$2,$3::uuid[],$4,$5::jsonb) as payload", "no share: the call as before");
  assert.deepEqual(await adapter.shareReply("reply", post), { saved: true });
  assert.deepEqual(seen.at(-1), ["select public.chat_share_set($1,$2) as payload", ["reply", post]]);
});

it("tells the Companion what was shared, as its own identity sees it, and nothing of what it cannot see", () => {
  const now = new Date("2026-12-10T10:05:00Z");
  const history = [
    said("你看这个", { kind: "POST", available: true, author: "林间", body: "今天的晚霞\n特别好看" }),
    said("[分享]", { kind: "COMMENT", available: true, author: "阿默", body: "我也看到了", post: { author: "林间", body: "今天的晚霞" } }),
    said("[分享]", { kind: "POST", available: false }),
    said("还有这条", { kind: "POST", available: true, author: "小雨", body: "" }),
  ];
  const { system, user } = replyPrompt(turn(history), [], {}, now);
  assert.match(user, /【主人】你看这个（分享了一条社区帖子，「林间」：今天的晚霞 特别好看）/);
  assert.match(user, /【主人】（分享了一条社区评论，「阿默」：我也看到了；它所在的帖子，「林间」：今天的晚霞）/, "a share alone has no words of its own");
  assert.match(user, /【主人】（分享了一条社区帖子：已经删除或你看不到）/);
  assert.match(user, /【主人】还有这条（分享了一条社区帖子，「小雨」：（只有图片））/);
  assert.match(system, /转发进来的社区内容/);
  assert.doesNotMatch(system, /\[分享:编号\]/, "no posts to share: not told how");
  assert.doesNotMatch(replyPrompt(turn([said("你好")]), [], {}, now).system, /转发进来的社区内容/, "no shares: no rule about them");

  const agent = agentMessages(turn([...history, said("好看", undefined, companion), said("嗯", { kind: "POST", available: true, author: "林间", body: "晚霞" }, companion)]), {}, now);
  assert.match(agent[0]!.content, /转发进来的社区内容/);
  assert.match(agent[1]!.content, /你看这个（分享了一条社区帖子，「林间」：今天的晚霞 特别好看）/);
  assert.equal(agent.at(-2)!.content, "嗯（分享了一条社区帖子，「林间」：晚霞）", "its own share, in its own words");
});

it("shows the Companion the posts it may share, and reads its [分享:n] mark", () => {
  const sharable = [{ postId: post, author: "林间", body: "今天的晚霞" }, { postId: comment, author: "小雨", body: "" }];
  const { system, user } = replyPrompt(turn([said("你好")], { sharable }), [], {}, new Date("2026-12-10T10:05:00Z"));
  assert.match(system, /\[分享:编号\]/);
  assert.match(user, /你最近在社区看到的帖子.*\n1\. 「林间」：今天的晚霞\n2\. 「小雨」：（只有图片）/);
  assert.deepEqual(splitShare(["看这个 [分享:2]", "【分享：1】还有"], sharable), { messages: ["看这个", "还有"], postId: comment }, "the first good mark counts; every mark goes");
  assert.deepEqual(splitShare(["[分享:9] 嗯", "[分享]"], sharable), { messages: ["嗯", ""], postId: null }, "a number not shown names nothing");
  assert.deepEqual(splitShare(["[分享:1]"]), { messages: [""], postId: null }, "nothing to share: the mark only goes");
  assert.deepEqual(splitShare(["我想分享一下"], sharable), { messages: ["我想分享一下"], postId: null }, "its own words stay");
});

it("shares the post its reply names once the reply is shown, and only then", async () => {
  const sharable = [{ postId: post, author: "林间", body: "今天的晚霞" }];
  const run = async (lines: string[], claim: ChatClaim, stored = true, saved = true) => {
    const shared: unknown[][] = []; const finished: unknown[][] = [];
    const port = new Proxy({
      claim: async () => (claims.shift() ?? null),
      finish: async (_reply: string, _claim: string, outcome: string, bodies: string[] | null) => { finished.push([outcome, bodies]); return stored; },
      shareReply: async (...args: unknown[]) => { shared.push(args); if (!saved) throw new Error("down"); return { saved }; },
      memoryBegin: async () => ({ status: "OFF" }), content: undefined,
    }, { get: (target, name) => (name in target ? target[name as keyof typeof target] : async () => ({})) }) as unknown as ChatPort;
    const claims = [claim];
    const traces: ReplyTrace[] = [];
    const model: ChatModel = { reply: async () => ({ messages: lines }) };
    await new ChatReplies(model, undefined, undefined, undefined, trace => { if (trace.event === "chat_reply") traces.push(trace); }).drain(chatId, port);
    return { finished, shared, trace: traces[0]!.shared };
  };
  assert.deepEqual(await run(["给你看个好看的 [分享:1]"], turn([said("你好")], { sharable })),
    { finished: [["SENT", ["给你看个好看的"]]], shared: [["reply", post]], trace: true }, "the Owner never sees the mark");
  assert.deepEqual((await run(["嗯 [分享:1]"], turn([said("你好")]))).shared, [], "not shown any posts: the mark only goes");
  assert.deepEqual((await run(["嗯 [分享:1]"], turn([said("你好")], { sharable }), false)).shared, [], "nothing for a reply that was not taken");
  assert.deepEqual((await run(["嗯 [分享:1]"], turn([said("你好")], { sharable }), true, false)).trace, undefined, "a share that fails leaves the reply as it is");
});
