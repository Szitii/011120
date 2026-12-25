import assert from "node:assert/strict";
import { it } from "node:test";
import { handleChatRequest } from "../src/http/routes.ts";
import { ChatCatalog, type CatalogFile } from "../src/chat/models.ts";
import { PlatformChatModel } from "../src/chat/platform.ts";
import { PostgresChatAdapter } from "../src/chat/postgres.ts";
import { diaryPrompt } from "../src/chat/prompt/background.ts";
import { ProviderError, type CallModel } from "../src/chat/providers.ts";
import { ChatReplies } from "../src/chat/replies.ts";
import { devChatModel } from "../src/chat/dev-model.ts";
import type { ChatModel, DiaryAnswer } from "../src/chat/model.ts";
import type { Booking, ChatPort, DiaryJob, DiaryStart, LifeJob, MemoryJob, ReservationDecision } from "../src/chat/port.ts";
import type { AuthenticatedOwnerSession } from "../src/http/types.ts";
import type { MvpHttpRequest } from "../src/base/http.ts";
import type { OwnerApiPort } from "../src/owner/port.ts";
import type { PostgresPersistenceError, SqlExecutor } from "../src/persistence/postgres/types.ts";
import type { DiaryEntry, DiaryWriteResult } from "../../contracts/chat.ts";

const ownerId = "00000000-0000-0000-0000-0000000001a1";
const companion = "00000000-0000-0000-0000-0000000002a1";
const entryId = "00000000-0000-0000-0000-00000000f001";
const entry: DiaryEntry = { id: entryId, companionId: companion, body: "今天很好。", writtenAt: "2026-11-23T12:00:00Z" };

const job = (overrides: Partial<DiaryJob> = {}): DiaryJob => ({
  status: "WRITE", entryId, claimId: "claim",
  companion: { companionId: companion, displayName: "小光", identity: { identitySummary: "温柔" },
    settings: { groupActivity: "NORMAL", companionInteraction: "NORMAL", model: null, revision: 1 } },
  messages: [
    { companionId: null, body: "今天下雨了\n记得收衣服", action: null, sentAt: "t1" },
    { companionId: companion, body: "记得带伞", action: null, sentAt: "t2" },
    { companionId: null, body: null, action: "HUG", sentAt: "t3" },
  ],
  posts: [{ kind: "POST", body: "雨天\n适合发呆", at: "t4" }, { kind: "COMMENT", body: "好".repeat(250), at: "t5" }],
  ...overrides,
});

/** A port for the diary: begin returns `start`; finish keeps a body as `entry`. */
function diaryPort(start: DiaryStart = job(), decisions: ReservationDecision[] = []) {
  const calls: unknown[][] = []; const finished: (string | null)[] = []; const booked: Booking[] = [];
  const port = {
    diary: async (...args: unknown[]) => { calls.push(["diary", ...args]); return { items: [], nextCursor: null, writing: false }; },
    deleteDiary: async (...args: unknown[]) => { calls.push(["deleteDiary", ...args]); return { deleted: true }; },
    diarySettings: async (...args: unknown[]) => { calls.push(["diarySettings", ...args]); return { frequency: "DAILY", revision: 1 }; },
    saveDiarySettings: async (...args: unknown[]) => { calls.push(["saveDiarySettings", ...args]); return {}; },
    diaryBegin: async (id: string) => { calls.push(["diaryBegin", id]); return start; },
    diaryReserve: async (_entry: string, _claim: string, booking: Booking) => {
      booked.push(booking); return decisions.shift() ?? { decision: "RESERVED", transactionId: `tx${booked.length}` };
    },
    diaryFinish: async (_entry: string, _claim: string, body: string | null) => { finished.push(body); return body === null ? null : { ...entry, body }; },
    settle: async () => undefined,
    memories: async () => ({ items: [] }),
  } as unknown as ChatPort;
  return { port, calls, finished, booked };
}

const request = (path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}): MvpHttpRequest => ({
  method, url: `/v0/${path}`, headers: { "Content-Type": "application/json", ...headers }, ...(body === undefined ? {} : { body }),
});
const session = (port: ChatPort): AuthenticatedOwnerSession => ({ ownerId, owner: {} as OwnerApiPort, chat: port });
const handle = (port: ChatPort, req: MvpHttpRequest, replies = new ChatReplies(devChatModel)) =>
  handleChatRequest(req, session(port), "trace", replies);
const refusal = (port: ChatPort, req: MvpHttpRequest) =>
  handle(port, req).then(() => "ok", (error: PostgresPersistenceError) => error.code);

it("routes diary requests to the database as the signed-in Owner", async () => {
  const { port, calls } = diaryPort();
  const cursor = encodeURIComponent(`2026-11-23T10:00:00Z|${entryId}`);
  assert.equal((await handle(port, request(`companions/${companion}/diary`)))?.status, 200);
  assert.equal((await handle(port, request(`companions/${companion}/diary?cursor=${cursor}`)))?.status, 200);
  assert.equal((await handle(port, request(`companions/${companion}/diary/${entryId}`, "DELETE")))?.status, 200);
  assert.equal((await handle(port, request(`companions/${companion}/diary-settings`)))?.status, 200);
  assert.equal((await handle(port, request(`companions/${companion}/diary-settings`, "PUT", { frequency: "OFF", revision: 3 })))?.status, 200);
  assert.equal((await handle(port, request(`companions/${companion}/diary-settings`, "PUT",
    { frequency: "DAILY", autoWrite: true, revision: 4 })))?.status, 200);
  const written = await handle(port, request(`companions/${companion}/diary`, "POST"));
  assert.equal(written?.status, 200);
  assert.equal((written?.body as DiaryWriteResult).status, "WRITTEN");
  assert.deepEqual(calls, [
    ["diary", companion, null, null],
    ["diary", companion, "2026-11-23T10:00:00Z", entryId],
    ["deleteDiary", companion, entryId],
    ["diarySettings", companion],
    ["saveDiarySettings", companion, { frequency: "OFF", revision: 3 }],
    ["saveDiarySettings", companion, { frequency: "DAILY", autoWrite: true, revision: 4 }],
    ["diaryBegin", companion],
  ]);
});

it("refuses malformed diary requests before they reach the database", async () => {
  const { port, calls } = diaryPort();
  for (const req of [
    request("companions/not-a-uuid/diary"),
    request(`companions/${companion}/diary/not-a-uuid`, "DELETE"),
    request(`companions/${companion}/diary?cursor=yesterday`),
    request(`companions/${companion}/diary-settings`, "PUT", { frequency: "HOURLY", revision: 1 }),
    request(`companions/${companion}/diary-settings`, "PUT", { frequency: "DAILY", revision: 0 }),
    request(`companions/${companion}/diary-settings`, "PUT", { frequency: "DAILY" }),
    request(`companions/${companion}/diary-settings`, "PUT", { frequency: "DAILY", revision: 1, extra: true }),
    request(`companions/${companion}/diary-settings`, "PUT", { frequency: "DAILY", autoWrite: "yes", revision: 1 }),
  ]) assert.equal(await refusal(port, req), "INVALID_INPUT", `${req.method} ${req.url}`);
  for (const req of [
    request(`companions/${companion}/diary`, "PUT"),
    request(`companions/${companion}/diary/${entryId}`),
    request(`companions/${companion}/diary-settings`, "POST"),
  ]) assert.equal(await refusal(port, req), "NOT_FOUND", `${req.method} ${req.url}`);
  assert.equal(await handle(port, request(`companions/${companion}/diary/${entryId}/x`)), undefined);
  assert.equal(calls.length, 0);
});

it("writes a diary entry only when the database says so, through the model and the safety scan", async () => {
  const write = async (answer: DiaryAnswer | Error | undefined, start: DiaryStart = job()) => {
    const { port, finished } = diaryPort(start);
    const model: ChatModel | undefined = answer === undefined ? undefined : {
      reply: async () => ({ pass: true }),
      diary: async () => { if (answer instanceof Error) throw answer; return answer; },
    };
    return [await new ChatReplies(model).writeDiary(companion, port), finished] as const;
  };
  const failed = (failure: DiaryWriteResult["failure"]) => ({ status: "FAILED", entry: null, nextAt: null, failure });

  assert.deepEqual(await write({ text: "x" }, { status: "OFF" }), [{ status: "OFF", entry: null, nextAt: null, failure: null }, []]);
  assert.deepEqual(await write({ text: "x" }, { status: "LOCAL_AGENT" }), [failed("DISABLED"), []], "the chat is with the Owner's own agent: no platform model is asked");
  assert.deepEqual((await write({ text: "x" }, { status: "NOT_DUE", nextAt: "2026-11-24T00:00:00Z" }))[0].nextAt, "2026-11-24T00:00:00Z");
  assert.deepEqual(await write({ text: " 今天很好。 " }), [{ status: "WRITTEN", entry: { ...entry, body: "今天很好。" }, nextAt: null, failure: null }, ["今天很好。"]]);
  assert.deepEqual(await write(undefined), [failed("UNAVAILABLE"), [null]]);
  assert.deepEqual(await write({ refused: true }), [failed("BLOCKED"), [null]]);
  assert.deepEqual(await write({ failed: "QUOTA" }), [failed("QUOTA"), [null]]);
  assert.deepEqual(await write({ text: "   " }), [failed("ERROR"), [null]]);
  assert.deepEqual(await write({ text: "长".repeat(2001) }), [failed("ERROR"), [null]]);
  assert.deepEqual(await write({ text: "我的 password: hunter2" }), [failed("BLOCKED"), [null]]);
  assert.deepEqual(await write(new Error("model down")), [failed("ERROR"), [null]]);
  // A reply-only model (an older stand-in) cannot write diaries.
  const { port } = diaryPort();
  assert.deepEqual(await new ChatReplies({ reply: async () => ({ pass: true }) }).writeDiary(companion, port), failed("UNAVAILABLE"));
  // The model hangs: the attempt fails after the timeout.
  const hanging = new ChatReplies({ reply: async () => ({ pass: true }), diary: () => new Promise(() => undefined) }, 5);
  assert.deepEqual(await hanging.writeDiary(companion, diaryPort().port), failed("ERROR"));
  // The attempt was given up meanwhile (finish not accepted).
  const stale = { ...diaryPort().port, diaryFinish: async () => null } as ChatPort;
  assert.deepEqual(await new ChatReplies(devChatModel).writeDiary(companion, stale), failed("ERROR"));
});

it("has a development fake diary that only repeats what happened", async () => {
  const signal = new AbortController().signal;
  const port = diaryPort().port;
  const text = (await devChatModel.diary!(job(), { port, signal }) as { text: string }).text;
  assert.match(text, /说了 1 句话，在小家里陪了我 1 次，我在社区写了 2 条。主人说：「今天下雨了 记得收衣服」/);
  assert.equal((await devChatModel.diary!(job({ messages: [], posts: [] }), { port, signal }) as { text: string }).text,
    "（开发环境假日记）主人和我说了 0 句话。");
});

it("builds the diary prompt from the persona, the masked chat and own posts", () => {
  const secret = job().messages.map((m, i) => (i === 0 ? { ...m, body: "今天下雨了\npassword: hunter2" } : m));
  const { system, user } = diaryPrompt(job({ messages: secret }));
  assert.match(system, /你是「小光」/);
  assert.match(system, /- 简介：温柔/);
  assert.match(system, /不编造/);
  assert.match(user, /【主人】今天下雨了\n  \[REDACTED_CREDENTIAL\]\n/);
  assert.match(user, /【小光】记得带伞/);
  assert.match(user, /【主人】（在小家里抱了抱你）/);
  assert.match(user, /- 【帖子】雨天 适合发呆/);
  assert.match(user, new RegExp(`- 【评论】${"好".repeat(200)}……`));
  assert.match(system, /- 写到主人时，用你平时对 TA 的叫法（[^）]*）；没有的话，就用「你」。材料里的「主人」只是标明是谁：你平时不这么叫 TA，就不写这两个字。/);
  // With a name, a time zone and real times: the name, today's date and a time line per day.
  const dated = diaryPrompt(job({ ownerName: "阿澈", companion: { ...job().companion, settings: { ...job().companion.settings, preferredUserTitle: "阿澈" } }, timeZone: "Asia/Shanghai", messages: [
    { companionId: null, body: "晚安", action: null, sentAt: "2026-11-25T15:40:00Z" },
    { companionId: null, body: "早", action: null, sentAt: "2026-11-26T00:10:00Z" },
  ] }), [], {}, new Date("2026-11-26T13:00:00Z"));
  assert.match(dated.system, /- 写到主人时用「阿澈」这个称呼。/);
  assert.match(dated.user, /^现在是 2026年11月26日 周四 21:00。\n\n上一篇日记之后/);
  assert.match(dated.user, /—— 11月25日 周三 23:40 ——\n【主人】晚安\n—— 11月26日 周四 08:10，隔了 9 小时 ——\n【主人】早/);
  assert.doesNotMatch(dated.system + dated.user, /图片|上一篇写得|日记的开头|今天是/, "nothing of what is not there");
  // What a picture shows, how the last entry began, and what today is to them; the other days they keep stay out.
  const now = new Date("2026-12-25T13:00:00Z");
  const kept = { today: "2026-12-25", together: "2026-09-17", own: [{ date: "2026-12-25", title: "第一次看海" }, { date: "2025-12-25", title: "领养团子" }, { date: "2026-12-24", title: "搬家" }] };
  const rich = diaryPrompt(job({ timeZone: "Asia/Shanghai", days: kept, lastEntry: "今天主人带我\n去看了海。", messages: [
    { companionId: null, body: "[图片]", action: null, sentAt: "2026-12-25T02:00:00Z", images: [{ path: "chat/a.jpg", description: "落日下的沙滩", tries: 1 }] }] }), [], {}, now);
  assert.match(rich.user, /\n今天是你们在一起的第 100 天，也是主人记下的日子「第一次看海」，也是主人记下的日子「领养团子」的 1 周年。\n/);
  assert.doesNotMatch(rich.user, /搬家/);
  assert.match(rich.user, /\n\n你上一篇日记的开头：\n今天主人带我 去看了海。\n\n上一篇日记之后/);
  assert.match(rich.user, /【主人】（图片：落日下的沙滩）/);
  assert.match(rich.system, /- 私聊里的（图片：……）是主人发的照片.*\n- 不要和上一篇写得一样/);
  const saysToday = (days: DiaryJob["days"], at = now) => /今天是.*。/.exec(diaryPrompt(job({ timeZone: "Asia/Shanghai", days }), [], {}, at).user)?.[0];
  assert.deepEqual([saysToday({ together: "2026-09-18", own: [] }), saysToday(null), saysToday({ together: "2025-12-25", married: "2024-12-25" }), saysToday({ married: "2026-12-25" }),
    saysToday({ together: "2026-12-25" }), saysToday({ divorced: "2026-12-25" })],
  [undefined, undefined, "今天是你们在一起 1 周年，也是你们结婚 2 周年。", "今天是主人和你结婚的日子。", "今天是你们在一起的第 1 天。", undefined]);
  const bare = diaryPrompt(job({ messages: [], posts: [], companion: { ...job().companion, identity: null } }));
  assert.doesNotMatch(bare.system, /确认过的你的人设/);
  assert.doesNotMatch(bare.user, /社区/);
  assert.match(bare.user, /（还没有消息）/);
});

it("writes a diary through a platform model: booked as a diary entry, with the default as fallback", async () => {
  const file: CatalogFile = {
    defaultModel: "big", decisionModel: "small",
    providers: { claude: { kind: "anthropic", apiKeyEnv: "CLAUDE_KEY" } },
    models: [
      { id: "big", name: "Big", provider: "claude", model: "claude-big", tier: "PREMIUM", inputPerMTok: 4, outputPerMTok: 20, enabled: true },
      { id: "small", name: "Small", provider: "claude", model: "claude-small", tier: "ECONOMY", inputPerMTok: 0.1, outputPerMTok: 0.5, enabled: true },
    ],
  };
  const catalog = new ChatCatalog(file, { CLAUDE_KEY: "k" });
  const called: string[] = [];
  const call: CallModel = async model => { called.push(model.model); return { text: "今天下雨。", inputTokens: 500, outputTokens: 40, refused: false, cutOff: false }; };
  const signal = new AbortController().signal;
  const picked = { ...job().companion, settings: { ...job().companion.settings, model: "small" } };

  const plain = diaryPort();
  assert.deepEqual(await new PlatformChatModel(catalog, call).diary(job({ companion: picked }), { port: plain.port, signal }), { text: "今天下雨。" });
  assert.deepEqual(plain.booked.map(b => [b.model, b.outputTokens]), [["claude-small", 2000]]);
  const switchedOff = diaryPort(job(), [{ decision: "DISABLED" }]);
  await new PlatformChatModel(catalog, call).diary(job({ companion: picked }), { port: switchedOff.port, signal });
  assert.deepEqual(switchedOff.booked.map(b => b.model), ["claude-small", "claude-big"]);
  assert.deepEqual(await new PlatformChatModel(catalog, call).diary(job(), { port: diaryPort(job(), [{ decision: "QUOTA" }]).port, signal }),
    { failed: "QUOTA" });
  const refusing: CallModel = async () => ({ text: "", inputTokens: 1, outputTokens: 1, refused: true, cutOff: false });
  assert.deepEqual(await new PlatformChatModel(catalog, refusing).diary(job(), { port: diaryPort().port, signal }), { refused: true });
  assert.deepEqual(await new PlatformChatModel(new ChatCatalog(file, {}), call).diary(job(), { port: diaryPort().port, signal }),
    { failed: "UNAVAILABLE" });

  // Memories it notes down: always on the cheap model, booked within what the ledger allows for this reason (16000 input, 1500 output tokens).
  const noted: Booking[] = [];
  const notesPort = (decision: ReservationDecision = { decision: "RESERVED", transactionId: "tx" }) => ({ ...diaryPort().port,
    memoryReserve: async (_companion: string, _claim: string, booking: Booking) => { noted.push(booking); return decision; } }) as ChatPort;
  const long = Array.from({ length: 40 }, (_, i) => ({ companionId: null, body: `${i}`.padEnd(200, "字"), action: null, sentAt: "2026-11-25T02:00:00Z" }));
  const notes: MemoryJob = { status: "WRITE", claimId: "c", companion: job().companion, messages: long,
    known: Array.from({ length: 60 }, (_, i) => ({ id: `m${i}`, source: "OWNER", body: "记".repeat(400) })) };
  const lines: CallModel = async model => { called.push(model.model); return { text: "- 主人怕黑\n- 主人周三生日", inputTokens: 500, outputTokens: 20, refused: false, cutOff: false }; };
  called.length = 0;
  assert.deepEqual(await new PlatformChatModel(catalog, lines).memory(notes, { port: notesPort(), signal }), { memories: [{ body: "主人怕黑", replaces: null }, { body: "主人周三生日", replaces: null }], followUps: [], summary: null });
  assert.deepEqual([called, noted.map(b => [b.model, b.outputTokens, b.inputTokens > 8000 && b.inputTokens < 16000])], [["claude-small"], [["claude-small", 1500, true]]]);
  assert.deepEqual(await new PlatformChatModel(catalog, lines).memory(notes, { port: notesPort({ decision: "QUOTA" }), signal }), { failed: "QUOTA" });
  assert.deepEqual(await new PlatformChatModel(catalog, refusing).memory(notes, { port: notesPort(), signal }), { refused: true });
  assert.deepEqual(await new PlatformChatModel(new ChatCatalog(file, {}), lines).memory(notes, { port: notesPort(), signal }), { failed: "UNAVAILABLE" });
  called.length = 0;
  await new PlatformChatModel(new ChatCatalog({ ...file, decisionModel: null }, { CLAUDE_KEY: "k" }), lines).memory(notes, { port: notesPort(), signal });
  assert.deepEqual(called, ["claude-big"], "no cheap model: the default");
});

it("writes the diary with less of the talk when the provider will not read all of it", async () => {
  const catalog = new ChatCatalog({ defaultModel: "m", decisionModel: null, providers: { p: { kind: "openai-compatible", baseUrl: "https://llm.example/v1", apiKeyEnv: "K" } },
    models: [{ id: "m", name: "M", provider: "p", model: "m", tier: "STANDARD", inputPerMTok: 1, outputPerMTok: 2, enabled: true }] }, { K: "k" });
  const said = (...bodies: string[]) => job({ messages: bodies.map((body, i) => ({ companionId: null, body, action: null, sentAt: `2026-12-25T0${i}:00:00Z` })) });
  const write = async (start: DiaryJob, ...unreadable: string[]) => {
    const { port, finished } = diaryPort(start), steps: (string | undefined)[] = [], told: string[] = [];
    const reserve = port.diaryReserve;
    Object.assign(port, { memories: async () => ({ items: [{ body: "主人喜欢雨天", source: "OWNER" }] }),
      diaryReserve: async (...args: Parameters<ChatPort["diaryReserve"]>) => { steps.push(args[3]); return reserve(...args); } });
    const call: CallModel = async (_model, { system, user }) => {
      told.push(system + user);
      if (unreadable.some(words => (system + user).includes(words))) throw new ProviderError("p", 400, { refused: true });
      return { text: "今天也好好过了。", inputTokens: 9, outputTokens: 9, refused: false, cutOff: false };
    };
    const { status } = await new ChatReplies(new PlatformChatModel(catalog, call)).writeDiary(companion, port);
    return { status, finished, steps, last: told.at(-1)! };
  };
  const all = await write(said("甲", "乙", "丙", "丁"));
  assert.deepEqual([all.status, all.steps, all.last.includes("没有留下来")], ["WRITTEN", [undefined], false]);
  const newer = await write(said("甲", "乙", "丙", "丁"), "甲");
  assert.deepEqual([newer.status, newer.steps, newer.finished], ["WRITTEN", [undefined, "newer"], ["今天也好好过了。"]]);
  assert.match(newer.last, /【主人】丙\n[^]*【主人】丁\n（这段时间你们还说过别的，没有留下来。不要猜，/);
  assert.match(newer.last, /主人喜欢雨天/);
  const older = await write(said("甲", "乙", "丙", "丁"), "丁");
  assert.deepEqual([older.steps, /【主人】甲[^]*【主人】乙/.test(older.last), /丙|很难受/.test(older.last)], [[undefined, "newer", "older"], true, false]);
  // Both halves, or something else it is told: from nothing that was said or written, but not as if nothing had been.
  for (const words of [["甲", "丁"], ["主人喜欢雨天"]]) {
    const none = await write(said("甲", "我不想活了", "丙", "丁"), ...words);
    assert.deepEqual([none.status, none.steps], ["WRITTEN", [undefined, "newer", "older", "none"]]);
    assert.match(none.last, /都没有留下来。[^]*只记得那时主人心里很难受/);
    assert.doesNotMatch(none.last, /甲|不想活|雨天|还没有消息/);
  }
  assert.deepEqual((await write(said("甲"), "甲")).steps, [undefined, "none"], "one message has no halves");
  const never = await write(said("甲", "乙"), "温柔");
  assert.deepEqual([never.status, never.finished], ["FAILED", [null]]);
});

it("writes a day of its own life through a platform model: booked as LIFE within 4000 input tokens, sampled like a reply", async () => {
  const file: CatalogFile = {
    defaultModel: "big", decisionModel: "small",
    providers: { claude: { kind: "anthropic", apiKeyEnv: "CLAUDE_KEY" } },
    models: [
      { id: "big", name: "Big", provider: "claude", model: "claude-big", tier: "PREMIUM", inputPerMTok: 4, outputPerMTok: 20, enabled: true },
      { id: "small", name: "Small", provider: "claude", model: "claude-small", tier: "ECONOMY", inputPerMTok: 0.1, outputPerMTok: 0.5, enabled: true },
    ],
  };
  const signal = new AbortController().signal;
  const life: LifeJob = { status: "WRITE", lifeId: "l", claimId: "c", day: "2026-12-12", recent: [],
    companion: { ...job().companion, identity: { body: "人".repeat(4000) } } };
  const asked: { model: string; purpose: unknown }[] = [];
  const call: CallModel = async (model, request) => { asked.push({ model: model.model, purpose: request.purpose }); return { text: "- 上午读了几页书\n- 下午学做了番茄炒蛋", inputTokens: 900, outputTokens: 30, refused: false, cutOff: false }; };
  const booked: Booking[] = [];
  const port = (decision: ReservationDecision = { decision: "RESERVED", transactionId: "tx" }) => ({ ...diaryPort().port,
    lifeReserve: async (_life: string, _claim: string, booking: Booking) => { booked.push(booking); return decision; } }) as ChatPort;
  const model = new PlatformChatModel(new ChatCatalog(file, { CLAUDE_KEY: "k" }), call);
  assert.deepEqual(await model.life(life, { port: port(), signal }), { text: "上午读了几页书\n下午学做了番茄炒蛋" });
  assert.deepEqual(asked, [{ model: "claude-big", purpose: "reply" }], "the Companion's model (here the default), its own voice");
  assert.deepEqual(booked.map(b => [b.outputTokens, b.inputTokens <= 4000]), [[300, true]], "a long persona is cut: the booking fits the reason");
  assert.deepEqual(await model.life(life, { port: port({ decision: "QUOTA" }), signal }), { failed: "QUOTA" });
  const refusing: CallModel = async () => ({ text: "", inputTokens: 1, outputTokens: 1, refused: true, cutOff: false });
  assert.deepEqual(await new PlatformChatModel(new ChatCatalog(file, { CLAUDE_KEY: "k" }), refusing).life(life, { port: port(), signal }), { refused: true });
  assert.deepEqual(await new PlatformChatModel(new ChatCatalog(file, {}), call).life(life, { port: port(), signal }), { failed: "UNAVAILABLE" });
});

it("maps diary payloads in the Postgres adapter", async () => {
  const seen: [string, readonly unknown[]][] = [];
  let rows: Record<string, unknown>[] = [{ payload: { ok: true } }];
  const executor: SqlExecutor = { query: async (sql, values) => { seen.push([sql, values]); return { rows } as never; } };
  const adapter = new PostgresChatAdapter(executor);
  await adapter.diary(companion, null, null);
  await adapter.deleteDiary(companion, entryId);
  await adapter.diarySettings(companion);
  await adapter.saveDiarySettings(companion, { frequency: "RARE", revision: 2 });
  assert.deepEqual(seen.at(-1)![1], [companion, "RARE", null, 2], "autoWrite left out: keep the current value");
  await adapter.saveDiarySettings(companion, { frequency: "RARE", autoWrite: false, revision: 3 });
  assert.deepEqual(seen.at(-1)![1], [companion, "RARE", false, 3]);
  rows = [{ payload: { status: "NOTHING_NEW" } }];
  assert.deepEqual(await adapter.diaryBegin(companion), { status: "NOTHING_NEW" });
  rows = [{ payload: { decision: "RESERVED", transactionId: "tx" } }];
  assert.deepEqual(await adapter.diaryReserve(entryId, "c", { provider: "p", model: "m", pricingVersion: "v", inputTokens: 1, outputTokens: 2, costMinor: 3 }),
    { decision: "RESERVED", transactionId: "tx" });
  assert.deepEqual(seen.at(-1)![1], [entryId, "c", "p", "m", "v", 1, 2, 3, entryId, ""]);
  rows = [{ payload: { accepted: true, entry } }];
  assert.deepEqual(await adapter.diaryFinish(entryId, "c", "今天很好。"), entry);
  rows = [{ payload: { accepted: false, entry: null } }];
  assert.equal(await adapter.diaryFinish(entryId, "c", null), null);
  rows = [{ payload: { accepted: true } }];
  assert.equal(await adapter.diaryFinish(entryId, "c", null), null);
  assert.deepEqual(seen.map(([sql]) => sql.match(/public\.(\w+)/)![1]), ["diary_list", "diary_delete", "diary_get_settings",
    "diary_update_settings", "diary_update_settings", "diary_begin", "diary_reserve", "diary_finish", "diary_finish", "diary_finish"]);
});
