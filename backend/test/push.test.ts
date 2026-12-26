import assert from "node:assert/strict";
import { it } from "node:test";
import { EXPO_PUSH_URL, EXPO_RECEIPTS_URL, PushSender, type PushJob } from "../src/push/sender.ts";
import type { SqlExecutor } from "../src/persistence/postgres/types.ts";

/** An answer of Expo's that is not a plain 200: the status, and what its body says (`broken`: a body that is no JSON). */
class Http {
  readonly status: number; readonly json: unknown; readonly broken: boolean;
  constructor(status: number, json?: unknown, broken = false) { this.status = status; this.json = json; this.broken = broken; }
}
const phone = (token: string, provider = "EXPO") => ({ provider, token, platform: "ios" });
const job = (id: string, ...devices: PushJob["devices"]): PushJob =>
  ({ id, title: "小光", body: "给你发了一条新消息", data: { kind: "REPLY", chatId: "c1" }, devices });

/** A sender whose database hands out `jobs` and whose Expo answers each request with what `expo` makes of its messages. */
function setup(jobs: PushJob[] | { fails: unknown }, expo: (messages: { to: string }[]) => unknown | Promise<unknown> = messages => ({ data: messages.map(() => ({ status: "ok", id: "t" })) }),
  options: { accessToken?: string; status?: number } = {}) {
  const queries: unknown[][] = []; const requests: { url: string; headers: Record<string, string>; messages: Record<string, unknown>[] }[] = []; const logs: string[] = [];
  const server: SqlExecutor = {
    query: async <Row extends Record<string, unknown>>(text: string, values: readonly unknown[]) => {
      queries.push([text, ...values]);
      if (!text.includes("push_claim")) return { rows: [{ payload: {} }] as unknown as Row[] };
      if (!Array.isArray(jobs)) throw jobs.fails;
      return { rows: [{ payload: jobs }] as unknown as Row[] };
    },
  };
  const post = (async (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => {
    const messages = JSON.parse(init.body) as Record<string, unknown>[];
    requests.push({ url, headers: init.headers, messages });
    assert.equal(init.method, "POST");
    assert.ok(init.signal instanceof AbortSignal, "a request that hangs is given up");
    const answer = await expo(messages as { to: string }[]);
    if (answer instanceof Http) return { status: answer.status, json: async () => { if (answer.broken) throw new Error("no JSON"); return answer.json; } };
    return { status: options.status ?? 200, json: async () => answer };
  }) as unknown as typeof fetch;
  const sender = new PushSender({ server, fetch: post, batch: 7, log: message => logs.push(message),
    ...(options.accessToken === undefined ? {} : { accessToken: options.accessToken }) });
  return { sender, queries, requests, logs };
}
const reported = (queries: unknown[][]) => queries.filter(query => String(query[0]).includes("push_done")).map(query => query.slice(1));
/** What was reported done: the notifications, and the phones that are gone. */
const done = (queries: unknown[][]) => reported(queries).map(query => query.slice(0, 2));
/** What Expo said to each message, as the database is told. */
const results = (queries: unknown[][]) => reported(queries).flatMap(query => JSON.parse(String(query[2])) as unknown[]);

it("sends each due notification to each of the Owner's phones and reports them done", async () => {
  const { sender, queries, requests, logs } = setup([job("j1", phone("ExponentPushToken[a]"), phone("ExponentPushToken[b]")), job("j2", phone("ExponentPushToken[c]"))]);
  assert.equal(await sender.round(), 2);
  assert.deepEqual(queries[0], ["select public.push_claim($1) as payload", 7]);
  assert.equal(requests.length, 1);
  assert.equal(requests[0]!.url, EXPO_PUSH_URL);
  assert.deepEqual(requests[0]!.headers, { accept: "application/json", "content-type": "application/json" });
  assert.deepEqual(requests[0]!.messages, [
    { to: "ExponentPushToken[a]", title: "小光", body: "给你发了一条新消息", data: { kind: "REPLY", chatId: "c1" }, sound: "default", priority: "high", collapseId: "j1" },
    { to: "ExponentPushToken[b]", title: "小光", body: "给你发了一条新消息", data: { kind: "REPLY", chatId: "c1" }, sound: "default", priority: "high", collapseId: "j1" },
    { to: "ExponentPushToken[c]", title: "小光", body: "给你发了一条新消息", data: { kind: "REPLY", chatId: "c1" }, sound: "default", priority: "high", collapseId: "j2" }]);
  assert.deepEqual(done(queries), [[["j1", "j2"], []]]);
  assert.equal(queries[1]![0], "select public.push_done($1::uuid[],$2::text[],$3::jsonb) as payload");
  assert.deepEqual(results(queries), ["a", "b", "c"].map(name => ({ token: `ExponentPushToken[${name}]`, id: "t" })), "with the number to ask by later");
  assert.deepEqual(logs, []);
});

it("asks nothing of Expo when nothing is due", async () => {
  const { sender, queries, requests } = setup([]);
  assert.equal(await sender.round(), 0);
  assert.deepEqual([queries.length, requests.length], [1, 0]);
});

it("forgets a phone Expo no longer knows, and does not send again what Expo refuses for another reason", async () => {
  const { sender, queries, logs } = setup([job("j1", phone("ExponentPushToken[gone]"), phone("ExponentPushToken[ok]")), job("j2", phone("ExponentPushToken[big]")),
    job("j3", phone("ExponentPushToken[odd]"))],
  messages => ({ data: messages.map(({ to }) => to.includes("gone") ? { status: "error", message: `${to} is not registered`, details: { error: "DeviceNotRegistered" } }
    : to.includes("big") ? { status: "error", message: "too big", details: { error: "MessageTooBig" } }
      : to.includes("odd") ? { status: "error" } : { status: "ok", id: "t" }) }));
  assert.equal(await sender.round(), 3);
  assert.deepEqual(done(queries), [[["j1", "j2", "j3"], ["ExponentPushToken[gone]"]]]);
  assert.deepEqual(results(queries), [{ token: "ExponentPushToken[gone]", error: "DeviceNotRegistered" }, { token: "ExponentPushToken[ok]", id: "t" },
    { token: "ExponentPushToken[big]", error: "MessageTooBig" }, { token: "ExponentPushToken[odd]", error: "unknown reason" }]);
  assert.deepEqual(logs, ["Push refused by Expo: MessageTooBig", "Push refused by Expo: unknown reason"], "no token and no words of a notification in the log");
});

it("leaves with the database what got no usable answer, to be handed out again", async () => {
  for (const [what, expo, status, log] of [
    ["Expo is down", () => ({ errors: [{ code: "INTERNAL" }] }), 503, "Push request failed: Expo answered 503"],
    ["the network fails", () => { throw new Error("socket hang up"); }, 200, "Push request failed: socket hang up"],
    ["something that is no Error is thrown", () => { throw "x"; }, 200, "Push request failed: unknown error"], // eslint-disable-line no-throw-literal
    ["fewer answers than messages", () => ({ data: [{ status: "ok" }] }), 200, "Push request failed: Expo's answer does not match the request"],
    ["an answer that is no ticket", (messages: unknown[]) => ({ data: messages.map(() => null) }), 200, "Push request failed: Expo's answer does not match the request"],
    ["no data at all", () => ({}), 200, "Push request failed: Expo's answer does not match the request"],
  ] as const) {
    const { sender, queries, logs } = setup([job("j1", phone("ExponentPushToken[a]"), phone("ExponentPushToken[b]"))], expo as never, { status });
    assert.equal(await sender.round(), 1, what);
    assert.deepEqual([done(queries), results(queries)], [[[[], []]], []], what);
    assert.deepEqual(logs, [log], what);
  }
});

it("sends a request Expo refuses as a whole again one message at a time, so one phone cannot cost the others their notification", async () => {
  // A token of another Expo project in a request makes Expo refuse all of it; alone, each message is fine or is refused for itself.
  const { sender, queries, requests, logs } = setup([job("j1", phone("ExponentPushToken[a]")), job("j2", phone("ExponentPushToken[other-project]")),
    job("j3", phone("ExponentPushToken[bad]")), job("j4", phone("ExponentPushToken[worse]")), job("j5", phone("ExponentPushToken[gone]"))],
  messages => messages.length > 1 ? new Http(400, { errors: [{ code: "PUSH_TOO_MANY_EXPERIENCE_IDS", message: "ExponentPushToken[a] and others" }] })
    : messages[0]!.to.includes("bad") ? new Http(400, { errors: [{ code: "VALIDATION_ERROR" }] })
      : messages[0]!.to.includes("worse") ? new Http(400, undefined, true)
        : messages[0]!.to.includes("gone") ? { data: [{ status: "error", details: { error: "DeviceNotRegistered" } }] }
          : { data: [{ status: "ok" }] });
  assert.equal(await sender.round(), 5);
  assert.deepEqual(requests.map(r => r.messages.map(m => m.to)), [
    ["ExponentPushToken[a]", "ExponentPushToken[other-project]", "ExponentPushToken[bad]", "ExponentPushToken[worse]", "ExponentPushToken[gone]"],
    ["ExponentPushToken[a]"], ["ExponentPushToken[other-project]"], ["ExponentPushToken[bad]"], ["ExponentPushToken[worse]"], ["ExponentPushToken[gone]"]]);
  assert.deepEqual(done(queries), [[["j1", "j2", "j3", "j4", "j5"], ["ExponentPushToken[gone]"]]], "every one is settled: sent, refused for good, or its phone forgotten");
  assert.deepEqual(logs, ["Push refused by Expo: VALIDATION_ERROR", "Push refused by Expo: HTTP 400"], "Expo's code only, never its words");
});

it("stops asking one at a time once Expo no longer answers, and keeps the rest for later", async () => {
  let request = 0;
  const { sender, queries, requests, logs } = setup([job("j1", phone("ExponentPushToken[a]")), job("j2", phone("ExponentPushToken[b]")), job("j3", phone("ExponentPushToken[c]"))],
    messages => {
      request += 1;
      if (messages.length > 1) return new Http(400, { errors: [{ code: "lower case is no code of Expo's" }] });
      if (request === 3) throw new Error("socket hang up");
      return { data: [{ status: "ok" }] };
    });
  assert.equal(await sender.round(), 3);
  assert.equal(requests.length, 3, "the third message is not tried after the second got no answer");
  assert.deepEqual(done(queries), [[["j1"], []]]);
  assert.deepEqual(logs, ["Push request failed: socket hang up"]);
});

it("does not take a request apart for a refusal that is about this server, not about a message", async () => {
  for (const status of [401, 403, 429]) {
    const { sender, queries, requests, logs } = setup([job("j1", phone("ExponentPushToken[a]")), job("j2", phone("ExponentPushToken[b]"))],
      () => new Http(status, { errors: [{ code: "UNAUTHORIZED" }] }));
    assert.equal(await sender.round(), 2);
    assert.deepEqual([requests.length, done(queries), logs], [1, [[[], []]], [`Push request failed: Expo answered ${status}`]]);
  }
});

it("takes the one ticket Expo gives for a request of one message", async () => {
  const { sender, queries } = setup([job("j1", phone("ExponentPushToken[a]"))], () => ({ data: { status: "ok", id: "t" } }));
  assert.equal(await sender.round(), 1);
  assert.deepEqual(done(queries), [[["j1"], []]]);
});

it("reports a notification done when no phone is left for it, or only phones of a service it does not speak", async () => {
  const { sender, queries, requests } = setup([job("j1"), job("j2", phone("some-other-token", "OTHER"))]);
  assert.equal(await sender.round(), 2);
  assert.equal(requests.length, 0);
  assert.deepEqual(done(queries), [[["j1", "j2"], []]]);
});

it("sends a hundred messages a request, and a notification is done only when all its requests were answered", async () => {
  const many = Array.from({ length: 12 }, (_, n) => job(`j${n}`, ...Array.from({ length: 10 }, (__, d) => phone(`ExponentPushToken[${n}-${d}]`))));
  let request = 0;
  const { sender, queries, requests } = setup(many, messages => {
    request += 1;
    if (request === 2) throw new Error("timeout");
    return { data: messages.map(() => ({ status: "ok" })) };
  });
  assert.equal(await sender.round(), 12);
  assert.deepEqual(requests.map(r => r.messages.length), [100, 20]);
  assert.deepEqual(done(queries), [[many.slice(0, 10).map(j => j.id), []]], "the two notifications of the failed request wait");
});

it("signs its requests when the Expo project asks for it", async () => {
  const { sender, requests } = setup([job("j1", phone("ExponentPushToken[a]"))], undefined, { accessToken: "secret" });
  await sender.round();
  assert.equal(requests[0]!.headers.authorization, "Bearer secret");
});

it("never throws: a database that fails is logged, and the next round runs", async () => {
  for (const [fails, log] of [[new Error("database down"), "Push round failed: database down"], ["x", "Push round failed: unknown error"]] as const) {
    const { sender, logs, requests } = setup({ fails });
    assert.equal(await sender.round(), 0);
    assert.equal(await sender.round(), 0);
    assert.deepEqual([logs, requests.length], [[log, log], 0]);
  }
});

it("runs one round at a time, on a timer that can be stopped", async () => {
  let release: () => void = () => undefined;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const { sender, requests } = setup([job("j1", phone("ExponentPushToken[a]"))], async messages => { await gate; return { data: messages.map(() => ({ status: "ok" })) }; });
  const first = sender.round();
  assert.equal(await sender.round(), 0, "a round that is still sending is not joined by another");
  release();
  assert.equal(await first, 1);
  assert.equal(requests.length, 1);
  const stop = sender.start(5);
  await new Promise(resolve => setTimeout(resolve, 40));
  stop();
  const sent = requests.length;
  assert.ok(sent > 1, "the timer ran rounds");
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(requests.length, sent, "and stopped");
});

it("tells the database what went out before it lets the server stop", async () => {
  let release: () => void = () => undefined;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const { sender, queries, requests } = setup([job("j1", phone("ExponentPushToken[a]"))], async messages => { await gate; return { data: messages.map(() => ({ status: "ok" })) }; });
  const stop = sender.start(5);
  while (requests.length === 0) await new Promise(resolve => setTimeout(resolve, 5));
  await new Promise(resolve => setTimeout(resolve, 15)); // the timer went off again meanwhile
  let stopped = false;
  const waited = stop().then(() => { stopped = true; });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(stopped, false, "Expo has not answered yet");
  release();
  await waited;
  assert.deepEqual([requests.length, done(queries)], [1, [[["j1"], []]]]);
});

/** A sender whose database hands out `ids` to ask about, and whose Expo answers with `answer`. */
function asking(ids: string[] | { fails: unknown }, answer: (ids: string[]) => unknown, status = 200, accessToken?: string) {
  const told: unknown[] = [], logs: string[] = [], asked: { url: string; headers: Record<string, string>; ids: string[] }[] = [];
  const server: SqlExecutor = { query: async <Row extends Record<string, unknown>>(text: string, values: readonly unknown[]) => {
    if (text === "select public.push_receipts_done($1::jsonb) as payload") { told.push(...JSON.parse(String(values[0])) as unknown[]); return { rows: [] as Row[] }; }
    assert.deepEqual([text, values], ["select public.push_receipts_due($1) as payload", [300]]);
    if (!Array.isArray(ids)) throw ids.fails;
    return { rows: [{ payload: ids }] as unknown as Row[] };
  } };
  const post = (async (url: string, init: { headers: Record<string, string>; body: string }) => {
    const body = JSON.parse(init.body) as { ids: string[] };
    asked.push({ url, headers: init.headers, ids: body.ids });
    const said = await answer(body.ids);
    return { status, json: async () => said };
  }) as unknown as typeof fetch;
  return { told, logs, asked, sender: new PushSender({ server, fetch: post, log: message => logs.push(message), ...(accessToken === undefined ? {} : { accessToken }) }) };
}

it("asks Expo what became of what it took, and tells the database what it knows by now", async () => {
  const { sender, told, logs, asked } = asking(["t-ok", "t-gone", "t-keys", "t-keys2", "t-odd", "t-later", "toString"], () => ({ data: {
    "t-ok": { status: "ok" }, "t-gone": { status: "error", message: "ExponentPushToken[x] is gone", details: { error: "DeviceNotRegistered" } },
    "t-keys": { status: "error", details: { error: "InvalidCredentials" } }, "t-keys2": { status: "error", details: { error: "InvalidCredentials" } },
    "t-odd": { status: "error", message: "ExponentPushToken[y]: a long story", details: { error: "a sentence, with a token in it: ExponentPushToken[y]" } }, "nobody asked": { status: "ok" } } }), 200, "secret");
  assert.equal(await sender.receipts(), 5);
  assert.deepEqual([asked.length, asked[0]!.url, asked[0]!.headers.authorization, asked[0]!.ids.length], [1, EXPO_RECEIPTS_URL, "Bearer secret", 7]);
  assert.deepEqual(told, [{ id: "t-ok" }, { id: "t-gone", error: "DeviceNotRegistered" }, { id: "t-keys", error: "InvalidCredentials" },
    { id: "t-keys2", error: "InvalidCredentials" }, { id: "t-odd", error: "unknown reason" }], "what Expo has no answer to yet is left for later");
  assert.deepEqual(logs, ["Push not delivered: InvalidCredentials (2)", "Push not delivered: unknown reason (1)"], "no token in the log; a phone that is gone is nothing to look into");
});

it("asks nothing when nothing waits, and leaves everything for later when Expo has no usable answer", async () => {
  const idle = asking([], () => ({}));
  assert.deepEqual([await idle.sender.receipts(), idle.asked.length], [0, 0]);
  const early = asking(["t-1"], () => ({ data: {} }));
  assert.deepEqual([await early.sender.receipts(), early.told, early.logs], [0, [], []], "too early is no error");
  for (const [answer, status, log] of [[() => ({}), 503, "Push receipts failed: Expo answered 503"], [() => ({ errors: [] }), 200, "Push receipts failed: Expo's answer has no receipts"],
    [() => ({ data: null }), 200, "Push receipts failed: Expo's answer has no receipts"], [() => { throw new Error("socket hang up"); }, 200, "Push receipts failed: socket hang up"],
    [() => { throw "x"; }, 200, "Push receipts failed: unknown error"]] as const) { // eslint-disable-line no-throw-literal
    const { sender, told, logs } = asking(["t-1"], answer, status);
    assert.deepEqual([await sender.receipts(), told, logs], [0, [], [log]]);
  }
  const down = asking({ fails: new Error("database down") }, () => ({}));
  assert.deepEqual([await down.sender.receipts(), await down.sender.receipts(), down.logs], [0, 0, ["Push receipts failed: database down", "Push receipts failed: database down"]]);
});

it("asks once at a time, on a timer of its own that stops with the other", async () => {
  let release: () => void = () => undefined;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const { sender, asked } = asking(["t-1"], async () => { await gate; return { data: { "t-1": { status: "ok" } } }; });
  const first = sender.receipts();
  assert.equal(await sender.receipts(), 0);
  release();
  assert.equal(await first, 1);
  const stop = sender.start(3_600_000, 5);
  await new Promise(resolve => setTimeout(resolve, 40));
  stop();
  const sent = asked.length;
  assert.ok(sent > 1, "the timer asked");
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(asked.length, sent, "and stopped");
});
