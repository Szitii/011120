import assert from "node:assert/strict";
import { createHook } from "node:async_hooks";
import { createSocket } from "node:dgram";
import { Resolver, type LookupAddress } from "node:dns";
import { lookup } from "node:dns/promises";
import { it } from "node:test";
import { handleOwnerRequest } from "../src/http/routes.ts";
import type { ChatClaim, ChatPort, DiaryJob, HistoryShare, MemoryJob } from "../src/chat/port.ts";
import { ChatReplies } from "../src/chat/replies.ts";
import { ConnectionFailed } from "../src/connections/failure.ts";
import { devChatModel } from "../src/chat/dev-model.ts";
import { BlockedAddressError, checkUrl, createPostJson, isPublicAddress, publicLookup, resolveWith, type PostJson } from "../src/connections/guard.ts";
import { checkConnection, Connections, testConnection, type Connection, type ConnectionCheck } from "../src/connections/model.ts";
import { ConnectedChatModel } from "../src/chat/connected.ts";
import { SecretBox } from "../src/connections/secret-box.ts";
import { wayOut } from "../src/content/guard.ts";
import { chatFromEnvironment } from "../src/chat/setup.ts";
import type { AuthenticatedOwnerSession } from "../src/base/session.ts";
import type { MvpHttpRequest } from "../src/base/http.ts";
import type { OwnerApiPort } from "../src/owner/port.ts";

const companion = "00000000-0000-0000-0000-0000000002a1";
const ownerId = "00000000-0000-0000-0000-0000000001a1";
const box = new SecretBox(Buffer.alloc(32, 7));

it("seals secrets so only this key opens them, and only for the same Companion", () => {
  const sealed = box.seal("sk-owner-key", companion);
  assert.match(sealed, /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/);
  assert.doesNotMatch(sealed, /owner-key/);
  assert.notEqual(box.seal("sk-owner-key", companion), sealed, "a fresh nonce each time");
  assert.equal(box.open(sealed, companion), "sk-owner-key");
  assert.throws(() => box.open(sealed, "00000000-0000-0000-0000-0000000002b1"), "bound to its Companion");
  assert.throws(() => new SecretBox(Buffer.alloc(32, 8)).open(sealed, companion), "another key");
  assert.throws(() => box.open("v2.a.b.c", companion), /Unknown/);
  assert.throws(() => new SecretBox(Buffer.alloc(16)), /32 bytes/);
  assert.equal(SecretBox.fromEnv({}), undefined);
  assert.equal(SecretBox.fromEnv({ CONNECTION_SECRET_KEY: Buffer.alloc(32, 7).toString("base64") })!.open(sealed, companion), "sk-owner-key");
});

it("only lets the server call public https addresses on port 443", () => {
  for (const address of ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"]) assert.ok(isPublicAddress(address), address);
  for (const address of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0",
    "224.0.0.1", "::1", "::", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "64:ff9b::a00:1", "2002:a00:1::", "::7f00:1", "::ffff:0:7f00:1", "4000::1", "not-an-ip"]) {
    assert.ok(!isPublicAddress(address), address);
  }
  assert.ok(isPublicAddress("::ffff:8.8.8.8"), "a mapped public IPv4");
  assert.equal(checkUrl("https://[::127.0.0.1]/v1"), "BLOCKED_ADDRESS");
  assert.ok(checkUrl("https://api.deepseek.com/v1") instanceof URL);
  assert.ok(checkUrl("https://agent.example.com:443/v1/chat/completions") instanceof URL);
  for (const bad of ["http://api.example.com", "https://user:pw@api.example.com", "https://api.example.com/?key=1", "https://api.example.com/#x",
    "https://api.example.com:8443/v1", "not a url", "https://api.example.com/ space", `https://api.example.com/${"a".repeat(500)}`]) {
    assert.equal(checkUrl(bad), "INVALID_URL", bad);
  }
  for (const bad of ["https://127.0.0.1/v1", "https://[::1]/v1", "https://169.254.169.254/latest", "https://localhost/v1",
    "https://db.internal/v1", "https://printer.local/v1", "https://a.localhost/v1"]) {
    assert.equal(checkUrl(bad), "BLOCKED_ADDRESS", bad);
  }
});

it("refuses a name that resolves to any private address, at connection time", async () => {
  const fake = (addresses: LookupAddress[] | Error) => ((_host: string, _options: unknown, done: (e: Error | null, a: LookupAddress[]) => void) =>
    addresses instanceof Error ? done(addresses, []) : done(null, addresses)) as never;
  const ask = (lookup: ReturnType<typeof publicLookup>, all: boolean) => new Promise<unknown>((resolve, reject) =>
    lookup("agent.example.com", { all }, (error: Error | null, address: unknown, family?: number) =>
      (error ? reject(error) : resolve(all ? address : [address, family]))));
  const ok = publicLookup(fake([{ address: "8.8.8.8", family: 4 }, { address: "2606:4700:4700::1111", family: 6 }]));
  assert.deepEqual(await ask(ok, false), ["8.8.8.8", 4]);
  assert.equal((await ask(ok, true) as LookupAddress[]).length, 2);
  await assert.rejects(ask(publicLookup(fake([{ address: "8.8.8.8", family: 4 }, { address: "10.0.0.5", family: 4 }])), false), /not public/);
  await assert.rejects(ask(publicLookup(fake([])), false), /not public/);
  await assert.rejects(ask(publicLookup(fake(new Error("ENOTFOUND"))), true), /ENOTFOUND/);
  const callback = await new Promise<unknown>((resolve, reject) =>
    ok("agent.example.com", ((error: Error | null, address: string) => (error ? reject(error) : resolve(address))) as never));
  assert.equal(callback, "8.8.8.8", "the options argument is optional");
  // The real HTTPS call never connects to a private address.
  const post = createPostJson(fake([{ address: "127.0.0.1", family: 4 }]));
  await assert.rejects(post(new URL("https://agent.example.com/v1"), {}, {}, { signal: AbortSignal.timeout(2000), timeoutMs: 2000 }), /not public/);
});

it("asks for both kinds of address, and finds a name that has only one of them", async () => {
  type Answer = string[] | Error;
  const ask = (four: Answer, six: Answer) => new Promise<unknown>((resolve, reject) => {
    const answer = (value: Answer) => (_name: string, done: (error: Error | null, addresses: string[]) => void) => { if (value instanceof Error) done(value, []); else done(null, value); };
    // IPv6 answers first.
    const late = (name: string, done: never) => { setImmediate(() => answer(four)(name, done)); };
    resolveWith({ resolve4: late, resolve6: answer(six) } as never)("agent.example.com", { all: true }, (error, addresses) => { if (error) reject(error); else resolve(addresses); });
  });
  const v4 = { address: "8.8.8.8", family: 4 }, v6 = { address: "2606:4700:4700::1111", family: 6 };
  assert.deepEqual(await ask([v4.address], [v6.address]), [v4, v6], "IPv4 first, whichever came first");
  assert.deepEqual(await ask([v4.address], new Error("ENODATA")), [v4]);
  assert.deepEqual(await ask(new Error("ETIMEOUT"), [v6.address]), [v6]);
  await assert.rejects(ask(new Error("ENOTFOUND"), new Error("ENOTFOUND")), /ENOTFOUND/);
});

it("does not keep the lookups of the rest of the server waiting for a name nobody answers for", async () => {
  const silent = createSocket("udp4");
  await new Promise<void>(resolve => silent.bind(0, "127.0.0.1", resolve));
  const resolver = new Resolver({ timeout: 200, tries: 1 });
  resolver.setServers([`127.0.0.1:${silent.address().port}`]);
  const post = createPostJson(resolveWith(resolver));
  const call = (ask: PostJson) => ask(new URL("https://nobody-answers.invalid/v1"), {}, {}, { signal: AbortSignal.timeout(5_000), timeoutMs: 5_000 }).then(() => "answered", (error: NodeJS.ErrnoException) => error.code);
  const waiting = Promise.all(Array.from({ length: 12 }, () => call(post)));
  let over = false;
  void waiting.then(() => { over = true; });
  await lookup("localhost");
  assert.equal(over, false, "the shared lookup answered first");
  assert.deepEqual([...new Set(await waiting)], ["ETIMEOUT"]);
  silent.close();
  // The same when no resolver is handed over: nothing of it goes through the threads of dns.lookup.
  const kinds = new Set<string>(), hook = createHook({ init: (_id, type) => { kinds.add(type); } }).enable();
  const gone = createPostJson()(new URL("https://nobody-answers.invalid/v1"), {}, {}, { signal: AbortSignal.timeout(50), timeoutMs: 50 }).catch(() => undefined);
  await gone;
  hook.disable();
  assert.deepEqual([kinds.has("QUERYWRAP"), kinds.has("GETADDRINFOREQWRAP")], [true, false]);
});

it("checks what the app sends before anything is called", () => {
  const byok = { kind: "BYOK", provider: "deepseek", model: "deepseek-chat", apiKey: "sk-abcdef", consent: true } as const;
  assert.deepEqual(checkConnection(byok),
    { kind: "BYOK", provider: "deepseek", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat", name: null, secret: "sk-abcdef" });
  assert.equal((checkConnection({ ...byok, baseUrl: "https://evil.example.com" }) as { baseUrl: string }).baseUrl,
    "https://api.deepseek.com/v1", "a preset's base cannot be changed");
  assert.equal((checkConnection({ ...byok, provider: "custom", baseUrl: "https://llm.example.com/v1/" }) as { baseUrl: string }).baseUrl,
    "https://llm.example.com/v1");
  for (const bad of [{ consent: false }, { provider: "nope" }, { model: "bad model" }, { apiKey: "has space" }, { apiKey: "" }, { apiKey: "short" }, { provider: "custom" }]) {
    assert.equal(checkConnection({ ...byok, ...bad } as never), "INVALID_INPUT", JSON.stringify(bad));
  }
  assert.equal(checkConnection({ ...byok, provider: "custom", baseUrl: "http://x.example.com" }), "INVALID_URL");
  assert.equal(checkConnection({ ...byok, provider: "custom", baseUrl: "https://10.0.0.1/v1" }), "BLOCKED_ADDRESS");
  const external = { kind: "EXTERNAL", name: " 我的本体 ", endpoint: "https://agent.example.com/v1/chat/completions", bearerToken: "", consent: true } as const;
  assert.deepEqual(checkConnection(external), { kind: "EXTERNAL", provider: null, baseUrl: "https://agent.example.com/v1/chat/completions",
    model: null, name: "我的本体", secret: "" });
  for (const bad of [{ name: " " }, { name: "名".repeat(41) }, { bearerToken: "a b" }, { model: "a b" }, { consent: false }]) {
    assert.equal(checkConnection({ ...external, ...bad } as never), "INVALID_INPUT", JSON.stringify(bad));
  }
  assert.equal(checkConnection({ ...external, endpoint: "https://192.168.0.2/chat" }), "BLOCKED_ADDRESS");
  assert.equal(checkConnection({ ...external, endpoint: "ftp://x" }), "INVALID_URL");
});

const completion = (text: string, finish = "stop") => ({ choices: [{ message: { content: text }, finish_reason: finish }] });

it("tests a connection with one tiny call and says why it failed", async () => {
  const connection = checkConnection({ kind: "BYOK", provider: "kimi", model: "moonshot-v1-8k", apiKey: "sk-kimi-123", consent: true }) as never;
  const seen: unknown[][] = [];
  const answer = (status: number, body: unknown): PostJson => async (...args) => { seen.push(args); return { status, body }; };
  assert.deepEqual(await testConnection(connection, answer(200, completion("你好呀"))), { result: "CONNECTED", httpStatus: 200 });
  const [url, headers, body] = seen[0]!;
  assert.equal(String(url), "https://api.moonshot.cn/v1/chat/completions");
  assert.deepEqual(headers, { authorization: "Bearer sk-kimi-123" });
  assert.equal((body as { model: string }).model, "moonshot-v1-8k");
  assert.equal((await testConnection(connection, answer(200, completion("", "length")))).result, "CONNECTED");
  assert.deepEqual(await testConnection(connection, answer(401, {})), { result: "AUTH_FAILED", httpStatus: 401 });
  assert.equal((await testConnection(connection, answer(403, {}))).result, "AUTH_FAILED");
  assert.deepEqual(await testConnection(connection, answer(404, {})), { result: "NOT_FOUND", httpStatus: 404 });
  assert.deepEqual(await testConnection(connection, answer(405, {})), { result: "ERROR", httpStatus: 405 });
  assert.deepEqual(await testConnection(connection, answer(200, { hello: 1 })), { result: "BAD_ANSWER", httpStatus: 200 });
  assert.deepEqual(await testConnection(connection, async () => { throw new Error("ETIMEDOUT"); }), { result: "UNREACHABLE" });
  const blocked = createPostJson(((_h: string, _o: unknown, done: (e: Error | null, a: LookupAddress[]) => void) =>
    done(null, [{ address: "10.0.0.1", family: 4 }])) as never);
  assert.deepEqual(await testConnection(connection, blocked), { result: "BLOCKED_ADDRESS" });
  const external = checkConnection({ kind: "EXTERNAL", name: "本体", endpoint: "https://agent.example.com/run", bearerToken: "", consent: true }) as never;
  seen.length = 0;
  assert.equal((await testConnection(external, answer(200, completion("在")))).result, "CONNECTED");
  assert.deepEqual([String(seen[0]![0]), seen[0]![1], "model" in (seen[0]![2] as object)], ["https://agent.example.com/run", {}, false]);
});

const settings = { groupActivity: "NORMAL", companionInteraction: "NORMAL", model: null, revision: 1 } as const;
const turn = (overrides: Partial<ChatClaim> = {}): ChatClaim => ({
  chatId: "c", replyId: "r", claimId: "k", replyTo: "OWNER", optional: false, direct: true,
  companion: { companionId: companion, displayName: "小光", identity: { identitySummary: "温柔" }, settings },
  members: [{ companionId: companion, displayName: "小光" }],
  history: [
    { companionId: null, body: "在吗 password: hunter2hunter2", action: null, mentions: [], sentAt: "t1" },
    { companionId: companion, body: "在的", action: null, mentions: [], sentAt: "t2" },
    { companionId: null, body: null, action: "PAT_HEAD", mentions: [], sentAt: "t3" },
  ],
  ...overrides,
});
const job: DiaryJob = { status: "WRITE", entryId: "e", claimId: "k", companion: turn().companion, messages: [], posts: [] };

function storePort(stored: Connection | null, switchedOn = true) {
  return { connection: async () => stored, memories: async () => ({ items: [{ body: "主人怕黑" }] }),
    modelsEnabled: async (models: unknown[]) => models.map(() => switchedOn) } as unknown as ChatPort;
}

it("answers through the Owner's key or agent, and through the platform without a connection", async () => {
  const sent: { url: string; headers: Record<string, string>; body: { messages: { role: string; content: string }[]; model?: string } }[] = [];
  const post = (text: string, finish = "stop"): PostJson => async (url, headers, body) => {
    sent.push({ url: String(url), headers, body: body as never });
    return { status: 200, body: completion(text, finish) };
  };
  const signal = new AbortController().signal;
  const byok: Connection = { kind: "BYOK", provider: "deepseek", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat",
    name: null, secret: box.seal("sk-ds-1234", companion) };
  const model = new ConnectedChatModel(devChatModel, box, post("好呀\n走吧"));
  const via: string[] = [], billed: number[] = [];
  const byokActivities: unknown[] = [];
  assert.deepEqual(await model.reply(turn(), { port: storePort(byok), signal, via: channel => via.push(channel), activity: item => byokActivities.push(item), billed: usage => { billed.push(usage.inputTokens); } }), { messages: ["好呀", "走吧"] });
  assert.equal(billed.length, 1, "what their own model counted goes into the reply's line too");
  assert.equal(byokActivities.length, 1, "BYOK reports verified memory recall activity");
  assert.equal(sent[0]!.url, "https://api.deepseek.com/v1/chat/completions");
  assert.deepEqual(sent[0]!.headers, { authorization: "Bearer sk-ds-1234" });
  assert.equal(sent[0]!.body.model, "deepseek-chat");
  assert.match(sent[0]!.body.messages[0]!.content, /主人怕黑/, "BYOK uses the platform prompt with memories");

  const external: Connection = { kind: "EXTERNAL", provider: null, baseUrl: "https://agent.example.com/run", model: null,
    name: "本体", secret: box.seal("", companion) };
  sent.length = 0;
  const agent = new ConnectedChatModel(undefined, box, post("嗯嗯"));
  const externalActivities: unknown[] = [];
  assert.deepEqual(await agent.reply(turn(), { port: storePort(external), signal, via: channel => via.push(channel), activity: item => externalActivities.push(item) }), { messages: ["嗯嗯"] });
  assert.equal(externalActivities.length, 0, "EXTERNAL never fabricates activities");
  const messages = sent[0]!.body.messages;
  assert.deepEqual(sent[0]!.headers, {}, "no token, no header");
  assert.deepEqual(messages.slice(1).map(m => [m.role, m.content]), [
    ["user", "在吗 [REDACTED_CREDENTIAL]"], ["assistant", "在的"], ["user", "（在小家里摸了摸你的头）"]]);
  assert.doesNotMatch(messages[0]!.content, /主人怕黑/, "an agent keeps its own memory");
  const group = turn({ direct: false, optional: true, members: [{ companionId: companion, displayName: "小光" }, { companionId: "o", displayName: "阿默" }],
    history: [{ companionId: "o", body: "大家好", action: null, mentions: [], sentAt: "t" }, { companionId: companion, body: "好", action: null, mentions: [], sentAt: "t" }] });
  sent.length = 0;
  await agent.reply(group, { port: storePort(external), signal });
  assert.deepEqual(sent[0]!.body.messages.slice(1).map(m => m.content), ["【阿默】大家好", "好", "（现在轮到你，小光。）"]);
  assert.match(sent[0]!.body.messages[0]!.content, /\[不说话\]/);

  assert.deepEqual(await new ConnectedChatModel(undefined, box, post("x")).reply(turn(), { port: storePort(null), signal }), { failed: "UNAVAILABLE" });
  assert.match((await new ConnectedChatModel(devChatModel, box, post("x")).reply(turn(), { port: storePort(null), signal }) as { messages: string[] })
    .messages[0]!, /开发环境/);
  await model.reply(turn(), { port: storePort(null), signal, via: channel => via.push(channel) });
  assert.deepEqual(via, ["BYOK", "EXTERNAL"], "the trace is told which of the Owner's connections answered; the platform says nothing");
  assert.deepEqual(await new ConnectedChatModel(undefined, box, async () => ({ status: 200, body: { choices: [{ message: { content: "" },
    finish_reason: "content_filter" }] } })).reply(turn(), { port: storePort(byok), signal }), { refused: true });
  await assert.rejects(new ConnectedChatModel(undefined, box, post("半句", "length")).reply(turn(), { port: storePort(byok), signal }), /cut off/);
  // No usable answer from the Owner's side: the error says which kind, so the failed reply can tell the Owner.
  const failing = (post: PostJson) => new ConnectedChatModel(undefined, box, post).reply(turn(), { port: storePort(byok), signal })
    .then(() => "answered", (error: unknown) => error instanceof ConnectionFailed ? error.reason : `other: ${String(error)}`);
  const answering = (status: number): PostJson => async () => ({ status, body: {} });
  assert.deepEqual(await Promise.all([401, 403, 402, 429, 404, 500, 502, 400, 301].map(status => failing(answering(status)))),
    ["AUTH_FAILED", "AUTH_FAILED", "NO_BALANCE", "RATE_LIMITED", "NOT_FOUND", "UNREACHABLE", "UNREACHABLE", "ERROR", "ERROR"]);
  assert.deepEqual([await failing(async () => ({ status: 200, body: undefined })), await failing(async () => { throw new BlockedAddressError(); }),
    await failing(async () => { throw new Error("The call timed out."); })], ["BAD_ANSWER", "BLOCKED_ADDRESS", "UNREACHABLE"]);
  // Longer than any model is let write: not read at all. (The thinking in front of a short answer may be long.)
  assert.deepEqual([await failing(post("\n".repeat(500_000) + "好")), await failing(post("好".repeat(24_001))), await failing(post(`<think>${"想".repeat(40_000)}</think>好呀`))], ["BAD_ANSWER", "BAD_ANSWER", "answered"]);
  assert.deepEqual([await failing(async () => ({ status: 200, body: { error: "model overloaded" } })), await failing(post("  "))], ["BAD_ANSWER", "BAD_ANSWER"],
    "JSON without a reply in it");

  // A model with a small context turns a long talk away: it is asked again with the end of it, once.
  const long = turn({ history: Array.from({ length: 300 }, (_, i) => ({ companionId: i % 2 === 0 ? null : companion, body: `第 ${i} 句`, action: null, mentions: [], sentAt: "2026-12-10T10:00:00Z" })) });
  const small = (limit: number): PostJson => async (url, headers, body) => {
    sent.push({ url: String(url), headers, body: body as never });
    return JSON.stringify(body).length > limit ? { status: 400, body: { error: "context length" } } : { status: 200, body: completion("好呀", "stop") };
  };
  sent.length = 0;
  assert.deepEqual(await new ConnectedChatModel(undefined, box, small(4_000)).reply(long, { port: storePort(byok), signal }), { messages: ["好呀"] });
  assert.deepEqual(sent.map(call => [call.body.messages[1]!.content.includes("】第 0 句"), call.body.messages[1]!.content.includes("】第 270 句"), "thinking" in call.body]),
    [[true, true, true], [true, true, false], [false, true, true]], "the whole of it once more without the words about thinking, which could have been what was wrong");
  sent.length = 0;
  await assert.rejects(new ConnectedChatModel(undefined, box, small(10)).reply(long, { port: storePort(byok), signal }), ConnectionFailed);
  assert.equal(sent.length, 4);

  // The operators' kill switch stops Owners' keys and agents too.
  sent.length = 0;
  assert.deepEqual(await model.reply(turn(), { port: storePort(byok, false), signal }), { failed: "DISABLED" });
  assert.deepEqual(await model.diary(job, { port: storePort(external, false), signal }), { failed: "DISABLED" });
  assert.equal(sent.length, 0, "nothing is sent while switched off");

  // Diary
  sent.length = 0;
  assert.deepEqual(await new ConnectedChatModel(undefined, box, post("今天很好")).diary(job, { port: storePort(byok), signal }), { text: "今天很好" });
  assert.match(sent[0]!.body.messages[0]!.content, /主人怕黑/);
  sent.length = 0;
  await new ConnectedChatModel(undefined, box, post("今天很好")).diary(job, { port: storePort(external), signal });
  assert.doesNotMatch(sent[0]!.body.messages[0]!.content, /主人怕黑/);
  // The last entry goes to neither, and the days they keep not to an agent: the privacy policy does not list them there.
  sent.length = 0;
  const rich = { ...job, lastEntry: "昨天去看了海", days: { today: "2026-12-25", own: [{ date: "2026-12-25", title: "搬家" }] } };
  for (const stored of [byok, external]) await new ConnectedChatModel(undefined, box, post("今天很好")).diary(rich, { port: storePort(stored), signal });
  assert.deepEqual(sent.map(call => JSON.stringify(call.body.messages)).map(text => [text.includes("昨天去看了海"), text.includes("搬家")]), [[false, true], [false, false]]);
  assert.deepEqual(await new ConnectedChatModel(undefined, box, post("x")).diary(job, { port: storePort(null), signal }), { failed: "UNAVAILABLE" });
  assert.match((await new ConnectedChatModel(devChatModel, box, post("x")).diary(job, { port: storePort(null), signal }) as { text: string }).text, /开发环境/);
  assert.deepEqual(await new ConnectedChatModel(undefined, box, async () => ({ status: 200, body: { choices: [{ message: { content: "" },
    finish_reason: "content_filter" }] } })).diary(job, { port: storePort(byok), signal }), { refused: true });
  await assert.rejects(new ConnectedChatModel(undefined, box, post("半", "length")).diary(job, { port: storePort(byok), signal }), /cut off/);

  // Memory notes: through the Owner's key; an agent keeps its own memories and is not asked.
  const notes: MemoryJob = { status: "WRITE", claimId: "c", companion: job.companion, known: [],
    messages: [{ companionId: null, body: "我怕黑", action: null, sentAt: "2026-11-25T02:00:00Z" }] };
  sent.length = 0;
  assert.deepEqual(await new ConnectedChatModel(undefined, box, post("主人怕黑")).memory(notes, { port: storePort(byok), signal }), { memories: [{ body: "主人怕黑", replaces: null }], followUps: [], summary: null });
  assert.match(sent[0]!.body.messages[1]!.content, /【主人】我怕黑/);
  sent.length = 0;
  // Cut off at the token limit: whole sentences are kept, half a summary is not.
  const cut = async () => ({ status: 200, body: { choices: [{ message: { content: "主人怕黑\n小结：主人在备考，说好" }, finish_reason: "length" }] } });
  assert.deepEqual(await new ConnectedChatModel(undefined, box, cut).memory(notes, { port: storePort(byok), signal }), { memories: [{ body: "主人怕黑", replaces: null }], followUps: [], summary: null });
  assert.deepEqual(await new ConnectedChatModel(devChatModel, box, post("x")).memory(notes, { port: storePort(external), signal }), { memories: [] });
  const day = { status: "WRITE" as const, lifeId: "l", claimId: "c", day: "2026-12-12", recent: [], companion: notes.companion as never };
  // A day of its own life: through the Owner's key (asked for only when the Owner chose so), the
  // platform's without a connection, never through an agent.
  assert.deepEqual(await new ConnectedChatModel(devChatModel, box, post("上午去看了海\n下午睡了午觉")).life(day, { port: storePort(byok), signal }),
    { text: "上午去看了海\n下午睡了午觉" });
  assert.equal(sent.length, 1);
  sent.length = 0;
  assert.deepEqual(await new ConnectedChatModel(devChatModel, box, post("x")).life(day, { port: storePort(null), signal }),
    { text: "（开发环境假生活）上午我在小家里过了第 1 天\n下午读了几页书" });
  assert.deepEqual(await new ConnectedChatModel(devChatModel, box, post("x")).life(day, { port: storePort(external), signal }), { failed: "UNAVAILABLE" });
  assert.deepEqual(await new ConnectedChatModel(devChatModel, box, post("x")).life(day, { port: storePort(byok, false), signal }), { failed: "DISABLED" });
  assert.deepEqual(await new ConnectedChatModel(undefined, box, post("x")).life(day, { port: storePort(null), signal }), { failed: "UNAVAILABLE" });
  assert.equal(sent.length, 0);
  assert.deepEqual(await new ConnectedChatModel(undefined, box, post("x")).memory(notes, { port: storePort(null), signal }), { failed: "UNAVAILABLE" });
  assert.match((await new ConnectedChatModel(devChatModel, box, post("x")).memory(notes, { port: storePort(null), signal }) as { memories: { body: string }[] }).memories[0]!.body, /开发环境假记忆/);
  assert.deepEqual(await new ConnectedChatModel(undefined, box, post("x")).memory(notes, { port: storePort(byok, false), signal }), { failed: "DISABLED" });
  assert.deepEqual(await new ConnectedChatModel(undefined, box, async () => ({ status: 200, body: { choices: [{ message: { content: "" },
    finish_reason: "content_filter" }] } })).memory(notes, { port: storePort(byok), signal }), { refused: true });
});

it("asks an Owner's model not to think, gives one that does the room for it, and never takes the thinking for the answer", async () => {
  const signal = new AbortController().signal;
  type Sent = { max_tokens?: number; max_completion_tokens?: number; messages: { content: string }[] } & Record<string, unknown>;
  const at = (provider: string): Connection => ({ kind: "BYOK", provider, baseUrl: "https://llm.example/v1", model: "m", name: null, secret: box.seal("sk-1234567", companion) });
  const run = async (provider: string, answer: (body: Sent) => { status: number; body: unknown }, ask = (model: ConnectedChatModel): Promise<unknown> => model.reply(turn(), { port: storePort(at(provider)), signal })) => {
    const sent: Sent[] = [];
    const model = new ConnectedChatModel(undefined, box, async (_url, _headers, body) => { sent.push(body as Sent); return answer(body as Sent); });
    const result = await ask(model).catch((error: unknown) => error instanceof ConnectionFailed ? error.reason : String(error));
    return { result, sent: sent.map(({ messages: _messages, model: _model, stream: _stream, ...rest }) => rest), bodies: sent };
  };
  const fine = () => ({ status: 200, body: completion("好呀") });
  const off = { thinking: { type: "disabled" } };
  for (const [provider, told] of [["deepseek", off], ["doubao", off], ["glm", off], ["minimax", off], ["qwen", { enable_thinking: false }], ["custom", {}]] as const) {
    assert.deepEqual((await run(provider, fine)).sent, [{ max_tokens: 2_000, ...told }], provider);
  }
  assert.deepEqual((await run("kimi", fine)).sent, [{ max_tokens: 8_000, reasoning_effort: "low" }], "its models cannot stop thinking: room for it from the start");
  // An older model that does not know the words: once more without them.
  const old = await run("glm", body => "thinking" in body ? { status: 400, body: { error: "unknown field thinking" } } : fine());
  assert.deepEqual([old.result, old.sent], [{ messages: ["好呀"] }, [{ max_tokens: 2_000, ...off }, { max_tokens: 2_000 }]]);
  // OpenAI's own models take the limit under another name only.
  const openai = await run("custom", body => body.max_tokens === undefined ? fine() : { status: 400, body: { error: { message: "Unsupported parameter: 'max_tokens'" } } });
  assert.deepEqual([openai.result, openai.sent], [{ messages: ["好呀"] }, [{ max_tokens: 2_000 }, { max_completion_tokens: 8_000 }]]);
  const tested = checkConnection({ kind: "BYOK", provider: "custom", baseUrl: "https://api.openai.com/v1", model: "gpt-5", apiKey: "sk-12345678", consent: true }) as Connection;
  assert.deepEqual(await testConnection(tested, async (_url, _headers, body) => "max_tokens" in (body as object) ? { status: 400, body: {} } : { status: 200, body: completion("你好") }),
    { result: "CONNECTED", httpStatus: 200 }, "and the test before it is saved finds out the same way");
  // Nothing but thinking until the limit: once more with room for both. A half answer in words is not asked for again.
  const thinker = await run("custom", body => ({ status: 200, body: completion(body.max_tokens! > 2_000 ? "<think>他累了</think>抱抱" : "<think>他说他累了，我该", body.max_tokens! > 2_000 ? "stop" : "length") }));
  assert.deepEqual([thinker.result, thinker.sent.map(body => body.max_tokens)], [{ messages: ["抱抱"] }, [2_000, 8_000]]);
  const endless = await run("deepseek", () => ({ status: 200, body: completion("", "length") }));
  assert.deepEqual([endless.result, endless.sent.length], ["BAD_ANSWER", 2], "the Owner is told that nothing usable came");
  assert.deepEqual(await run("deepseek", () => ({ status: 200, body: completion("说到一半", "length") })).then(r => [r.result, r.sent.length]), ["CutOffError: the text was cut off", 1]);

  // Its guesses about the Owner are not memories, and a diary or a post is what stands after them.
  const thinking = "<think>主人说自己可能病了，也许是开玩笑，先不要记。\n主人是不是在撒谎？</think>\n主人怕黑";
  const told = (body: unknown) => () => ({ status: 200, body });
  const ask = { port: storePort(at("custom")), signal };
  const notes: MemoryJob = { status: "WRITE", claimId: "c", companion: job.companion, known: [], messages: [{ companionId: null, body: "我怕黑", action: null, sentAt: "2026-11-25T02:00:00Z" }] };
  assert.deepEqual((await run("custom", told(completion(thinking)), model => model.memory(notes, ask))).result, { memories: [{ body: "主人怕黑", replaces: null }], followUps: [], summary: null });
  assert.deepEqual((await run("custom", told(completion("<think>写什么好</think>\n今天很好")), model => model.diary(job, ask))).result, { text: "今天很好" });
  assert.deepEqual((await run("custom", told(completion("<think>写什么好</think>\n下雨了")), model => model.post({ companion: job.companion, localTime: "12/24 10:00", own: [], others: [] } as never, ask))).result, { text: "下雨了" });
});

it("answers through the Owner's key after a sentence their provider will not read", async () => {
  const signal = new AbortController().signal;
  const byok: Connection = { kind: "BYOK", provider: "deepseek", baseUrl: "https://api.deepseek.com/v1", model: "m", name: null, secret: box.seal("sk-1234567", companion) };
  const sent: string[] = [], faults: string[] = [];
  const model = new ConnectedChatModel(undefined, box, async (_url, _headers, body) => {
    const words = JSON.stringify(body);
    sent.push(words);
    return words.includes("敏感词甲") ? { status: 400, body: { error: { message: "Content Exists Risk" } } } : { status: 200, body: completion("好呀") };
  });
  const said = (body: string, companionId: string | null = null) => ({ companionId, body, action: null, mentions: [], sentAt: "2026-12-10T10:00:00Z" });
  const reply = (history: ChatClaim["history"]) => { sent.length = 0; return model.reply(turn({ history }), { port: storePort(byok), signal, fault: word => faults.push(word) }); };
  assert.deepEqual([await reply([said("敏感词甲"), said("唔", companion), said("中午吃什么")]), sent.length], [{ messages: ["好呀"] }, 2], "what was said since it last spoke");
  assert.deepEqual([await reply([said("敏感词甲"), said("中午吃什么")]), sent.length], [{ messages: ["好呀"] }, 3], "then the last message alone");
  assert.deepEqual([await reply([said("敏感词甲")]), faults], [{ refused: true }, ["REFUSED", "REFUSED", "REFUSED"]]);
  // The same words, passed over with a line of the server's own: they are left out from then on.
  assert.deepEqual([await reply([said("敏感词甲"), said(wayOut("r"), companion), said("中午吃什么")]), sent.length, sent[0]!.includes("（这句没有处理）")], [{ messages: ["好呀"] }, 1, true]);
  const notes: MemoryJob = { status: "WRITE", claimId: "c", companion: job.companion, known: [], messages: [{ companionId: null, body: "敏感词甲", action: null, sentAt: "2026-11-25T02:00:00Z" }] };
  assert.deepEqual(await model.memory(notes, { port: storePort(byok), signal }), { refused: true });
});

it("sends an address the Owner entered no more than they agreed to: no city, no posts of theirs, and of others' only public ones", async () => {
  const said = (body: string, share: HistoryShare) => ({ companionId: null, body, action: null, mentions: [], sentAt: "2026-12-23T01:00:00Z", share });
  const claim = turn({ city: { name: "杭州", latitude: 30.3, longitude: 120.2, timeZone: "Asia/Shanghai" }, weather: "小雨，8°C",
    ownerPosts: [{ postId: "p1", postedAt: "2026-12-22T01:00:00Z", body: "主人自己的动态", images: 0, likes: 0, comments: 0 }],
    sharable: [{ postId: "p2", author: "阿木", body: "关注的人发的动态" }],
    history: [said("看这条", { kind: "POST", available: true, public: true, author: "小满", body: "公开的动态" }),
      said("还有这条", { kind: "POST", available: true, public: false, author: "小寒", body: "只给关注者看的动态" }),
      said("和这条评论", { kind: "COMMENT", available: true, author: "小雪", body: "不知道公不公开的评论", post: { author: "小寒", body: "原动态" } })] });
  const signal = new AbortController().signal;
  const prompts: string[] = [];
  const post: PostJson = async (_url, _headers, body) => {
    prompts.push(JSON.stringify((body as { messages: unknown }).messages));
    return { status: 200, body: { choices: [{ message: { content: "好" }, finish_reason: "stop" }] } };
  };
  const byok: Connection = { kind: "BYOK", provider: "custom", baseUrl: "https://llm.example.com/v1", model: "m", name: null, secret: box.seal("sk-1234567", companion) };
  const external: Connection = { kind: "EXTERNAL", provider: null, baseUrl: "https://agent.example.com/run", model: null, name: "本体", secret: box.seal("", companion) };
  for (const stored of [byok, external]) await new ConnectedChatModel(undefined, box, post).reply(claim, { port: storePort(stored), signal });
  assert.equal(prompts.length, 2);
  for (const prompt of prompts) {
    assert.match(prompt, /看这条/);
    assert.match(prompt, /公开的动态/);
    assert.doesNotMatch(prompt, /杭州|小雨|主人自己的动态|关注的人发的动态|只给关注者看的|不知道公不公开|小寒|小雪|原动态/);
  }
  // The platform's own model still gets the turn as it is.
  let given: ChatClaim | undefined;
  await new ConnectedChatModel({ reply: async t => { given = t; return { messages: ["好"] }; } }, box, post).reply(claim, { port: storePort(null), signal });
  assert.equal(given, claim);
});

it("limits connection tests per Owner", () => {
  let now = 0;
  const connections = new Connections(box, async () => ({ result: "CONNECTED" }), () => now);
  for (let i = 0; i < 10; i += 1) assert.ok(connections.allow("a"));
  assert.equal(connections.allow("a"), false);
  assert.ok(connections.allow("b"), "per Owner");
  now = 600_001;
  assert.ok(connections.allow("a"), "ten minutes later");
});

it("routes connections: tests before saving, never returns the key, 501 without a server key", async () => {
  const calls: unknown[][] = [];
  const port = {
    connectionView: async (...args: unknown[]) => { calls.push(["view", ...args]); return { kind: "PLATFORM" }; },
    saveConnection: async (...args: unknown[]) => { calls.push(["save", ...args]); return { kind: "BYOK", keyHint: args[2] }; },
    removeConnection: async (...args: unknown[]) => { calls.push(["remove", ...args]); return { kind: "PLATFORM" }; },
  } as unknown as ChatPort;
  const session: AuthenticatedOwnerSession = { ownerId, owner: {} as OwnerApiPort, chat: port };
  const replies = new ChatReplies();
  const request = (method: string, body?: unknown): MvpHttpRequest => ({ method, url: `/v0/companions/${companion}/connection`,
    headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body }) });
  let result: ConnectionCheck = { result: "AUTH_FAILED", httpStatus: 401 };
  const connections = new Connections(box, async () => result);
  const handle = (req: MvpHttpRequest, c: Connections | undefined = connections) => handleOwnerRequest(req, session, "t", replies, undefined, c);
  const byok = { kind: "BYOK", provider: "glm", model: "glm-4-flash", apiKey: "sk-glm-abcd1234", consent: true };

  assert.deepEqual((await handle(request("GET")))!.body, { kind: "PLATFORM" });
  assert.deepEqual((await handle(request("DELETE")))!.body, { kind: "PLATFORM" });
  assert.deepEqual((await handle(request("PUT", byok)))!.body, { result: "AUTH_FAILED", connection: { kind: "PLATFORM" }, httpStatus: 401 });
  assert.ok(!calls.some(c => c[0] === "save"), "a failed test saves nothing");
  result = { result: "CONNECTED", httpStatus: 200 };
  const saved = await handle(request("PUT", byok));
  assert.deepEqual(saved!.body, { result: "CONNECTED", connection: { kind: "BYOK", keyHint: "1234" } });
  const save = calls.find(c => c[0] === "save")!;
  const stored = save[2] as Connection;
  assert.equal(box.open(stored.secret, companion), "sk-glm-abcd1234", "sealed for this Companion");
  assert.doesNotMatch(JSON.stringify(saved!.body), /sk-glm/);
  await handle(request("PUT", { ...byok, apiKey: "sk-short1" }));
  assert.equal(calls.at(-1)![3], "", "a key under 12 characters gets no hint, so it is never stored in clear");
  assert.deepEqual((await handle(request("PUT", { ...byok, provider: "custom", baseUrl: "https://10.0.0.1/v1" })))!.body,
    { result: "BLOCKED_ADDRESS", connection: { kind: "PLATFORM" } });
  assert.equal((await handleOwnerRequest(request("PUT", byok), session, "t", replies))!.status, 501);
  const refusal = (req: MvpHttpRequest) => handle(req).then(() => "ok", (e: { code?: string }) => e.code);
  for (const bad of [{ ...byok, kind: "OTHER" }, { ...byok, extra: 1 }, { ...byok, apiKey: 5 }, { ...byok, consent: "yes" },
    { ...byok, baseUrl: 7 }, { ...byok, consent: false }, { ...byok, provider: "custom", baseUrl: "http://x.example.com" },
    { kind: "EXTERNAL", name: "x", endpoint: "https://a.example.com", bearerToken: "", consent: true, model: 3 }]) {
    assert.equal(await refusal(request("PUT", bad)), "INVALID_REQUEST", JSON.stringify(bad));
  }
  assert.equal(await refusal(request("POST", byok)), "RESOURCE_NOT_FOUND");
  const busy = new Connections(box, async () => ({ result: "CONNECTED" }), () => 0);
  for (let i = 0; i < 10; i += 1) busy.allow(ownerId);
  assert.equal((await handle(request("PUT", byok), busy))!.status, 429);
});

it("takes over another Companion's connection: opened and sealed again on the server, tested, never sent back", async () => {
  const other = "00000000-0000-0000-0000-0000000002a9";
  const calls: unknown[][] = [];
  let source: Connection | null = { kind: "BYOK", provider: "glm", baseUrl: "https://open.bigmodel.cn/api/paas/v4", model: "glm-4-flash", name: null,
    secret: box.seal("sk-glm-abcd1234", other) };
  const port = {
    connectionView: async () => ({ kind: "PLATFORM" }),
    connection: async (...args: unknown[]) => { calls.push(["secret", ...args]); return source; },
    saveConnection: async (...args: unknown[]) => { calls.push(["save", ...args]); return { kind: "BYOK", keyHint: args[2] }; },
  } as unknown as ChatPort;
  const session: AuthenticatedOwnerSession = { ownerId, owner: {} as OwnerApiPort, chat: port };
  const put = (body: unknown): MvpHttpRequest => ({ method: "PUT", url: `/v0/companions/${companion}/connection`, headers: { "Content-Type": "application/json" }, body });
  const tested: Connection[] = [];
  let result: ConnectionCheck = { result: "AUTH_FAILED", httpStatus: 401 };
  const connections = new Connections(box, async connection => { tested.push(connection); return result; });
  const handle = (body: unknown, c: Connections | undefined = connections) => handleOwnerRequest(put(body), session, "t", new ChatReplies(), undefined, c);
  const copy = { copyFrom: other, consent: true };

  assert.deepEqual((await handle(copy))!.body, { result: "AUTH_FAILED", connection: { kind: "PLATFORM" }, httpStatus: 401 }, "a key that stopped working is not copied");
  assert.equal(tested[0]!.secret, "sk-glm-abcd1234", "the test call uses the opened key");
  assert.ok(!calls.some(c => c[0] === "save"));
  result = { result: "CONNECTED" };
  const saved = await handle(copy);
  assert.deepEqual(saved!.body, { result: "CONNECTED", connection: { kind: "BYOK", keyHint: "1234" } });
  const [, target, stored, hint] = calls.find(c => c[0] === "save")! as [string, string, Connection, string];
  assert.deepEqual([target, stored.provider, stored.baseUrl, stored.model, hint], [companion, "glm", "https://open.bigmodel.cn/api/paas/v4", "glm-4-flash", "1234"]);
  assert.equal(box.open(stored.secret, companion), "sk-glm-abcd1234", "sealed again for the Companion that takes it over");
  assert.throws(() => box.open(stored.secret, other));
  assert.doesNotMatch(JSON.stringify(saved!.body), /sk-glm/);
  assert.deepEqual(calls.filter(c => c[0] === "secret").map(c => c[1]), [other, other]);

  const refusal = (body: unknown, c?: Connections) => handle(body, c).then(r => r!.status, (e: { code?: string }) => e.code);
  for (const bad of [{ copyFrom: other }, { copyFrom: other, consent: false }, { copyFrom: companion, consent: true }, { copyFrom: "not-a-uuid", consent: true },
    { copyFrom: other, consent: true, kind: "BYOK" }]) {
    assert.equal(await refusal(bad), "INVALID_REQUEST", JSON.stringify(bad));
  }
  source = null;
  assert.equal(await refusal(copy), "INVALID_STATE", "the other Companion uses the platform");
  assert.equal((await handleOwnerRequest(put(copy), session, "t", new ChatReplies()))!.status, 501);
});

it("turns connections on only with a server key", () => {
  assert.equal("connections" in chatFromEnvironment("supabase-auth", {}), false);
  const on = chatFromEnvironment("supabase-auth", { CONNECTION_SECRET_KEY: Buffer.alloc(32, 1).toString("base64") });
  assert.ok(on.connections instanceof Connections);
});
