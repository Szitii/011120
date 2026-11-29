import assert from "node:assert/strict";
import { it } from "node:test";
import { EXPO_PUSH_URL, PushSender, type PushJob } from "../src/push/sender.ts";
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
const done = (queries: unknown[][]) => queries.filter(query => String(query[0]).includes("push_done")).map(query => query.slice(1));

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
    assert.deepEqual(done(queries), [[[], []]], what);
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
