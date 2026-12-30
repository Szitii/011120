import assert from "node:assert/strict";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { after, it } from "node:test";
import { gunzipSync } from "node:zlib";
import { createMobileHttpServer } from "../src/http/mobile-server.ts";
import { ApiAuthenticationError } from "../src/base/http.ts";
import type { AuthenticatedOwnerSession } from "../src/base/session.ts";
import type { OwnerApiPort } from "../src/owner/port.ts";

const patches: unknown[] = [];
let reading = async (): Promise<boolean> => true;
const owner = { updateControls: async (input: { patch: unknown }) => { patches.push(input.patch); return { ok: true }; }, listOwnerCompanions: async () => companions(), chatLogTwinOpen: () => reading() } as unknown as OwnerApiPort;
const replied: (readonly string[])[] = [];
let waiting: (() => void) | undefined;
let companions: () => unknown = () => [];
const server = createMobileHttpServer({
  resolve: async token => {
    if (token === "slow") await new Promise<void>(resolve => { waiting = resolve; });
    else if (token === "agent") {
      return { ownerId: "o1", owner, agent: { keyId: "k1", companionId: "c1", scopes: ["CHAT_REPLY"] }, localAgentChat: {
        ready: async () => undefined, claim: async () => null, reply: async (_id, _claim, _hash, bodies) => { replied.push(bodies); return true; } } };
    }
    else if (token.startsWith("owner-")) return { ownerId: token, owner };
    else if (token !== "good") throw new ApiAuthenticationError("INVALID_TOKEN");
    return { ownerId: "o1", owner } satisfies AuthenticatedOwnerSession;
  },
}, "supabase-auth");
const port = await new Promise<number>(resolve => server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)));
after(() => { server.closeAllConnections(); server.close(); });

const read = async (response: IncomingMessage) => {
  let text = "";
  for await (const chunk of response) text += chunk;
  return { status: response.statusCode!, headers: response.headers, body: text === "" ? undefined : JSON.parse(text) as { code?: string } };
};
/** Sends the head and the first `sent` bytes of a body, and answers with the request (to go on sending) and the response. */
const begin = (token: string | undefined, path: string, length: number | undefined, first: string, method = "POST", to = port) => {
  const request = httpRequest({ port: to, host: "127.0.0.1", path, method, headers: { "content-type": "application/json",
    ...(token === undefined ? {} : { authorization: `Bearer ${token}` }), ...(length === undefined ? {} : { "content-length": length }) } });
  const answered = new Promise<Awaited<ReturnType<typeof read>>>((resolve, reject) => { request.on("response", r => { read(r).then(resolve, reject); }); request.on("error", reject); });
  request.write(first);
  return { request, answered };
};
const controls = "/v0/controls?companionId=00000000-0000-0000-0000-0000000002a1";

it("answers a request nobody signed while its body is still on the way, and the caller hears it", async () => {
  for (const token of [undefined, "bad"]) {
    const { request, answered } = begin(token, "/v0/companion-imports/chat-log", 4_000_000, "{".padEnd(1000));
    const answer = await answered; // 3,999,000 bytes are still to come
    assert.deepEqual([answer.status, answer.body?.code], [401, token === undefined ? "AUTHENTICATION_REQUIRED" : "INVALID_TOKEN"]);
    await new Promise<void>((resolve, reject) => { request.on("error", reject); request.end("x".repeat(3_999_000), resolve); });
  }
});

it("reads the body once the sign-in is good, and answers for one that is too large or no JSON", async () => {
  const send = async (token: string, body: string, headers: Record<string, string> = {}) => {
    const response = await fetch(`http://127.0.0.1:${port}${controls}`, { method: "PATCH", body,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "if-match": "1", "idempotency-key": "0123456789abcdef", ...headers } });
    return [response.status, (await response.json() as { code?: string }).code];
  };
  assert.deepEqual(await send("good", JSON.stringify({ notificationsEnabled: true })), [200, undefined]);
  assert.deepEqual(patches, [{ notificationsEnabled: true }]);
  assert.deepEqual(await send("good", "{not json"), [400, "INVALID_JSON"]);
  assert.deepEqual(await send("good", `"${"x".repeat(1024 * 1024)}"`), [413, "REQUEST_TOO_LARGE"]);
  assert.deepEqual(await send("bad", "{not json"), [401, "INVALID_TOKEN"], "nothing is said of the body");
  // Sent in pieces, without saying how long it will be.
  const { request, answered } = begin("good", "/v0/chat-logs/speakers", undefined, `{"text":`);
  request.end(`"你好"}`);
  assert.equal((await answered).status, 400);
});

it("takes 64 KB, and more only where a recording, a card, a letter, an export or an agent's reply comes in", async () => {
  const id = "00000000-0000-4000-8000-000000000001", KB = 1024;
  const post = async (path: string, body: string, token = "good", method = "POST") => {
    const response = await fetch(`http://127.0.0.1:${port}/v0/${path}`, { method, body, headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "idempotency-key": "0123456789abcdef" } });
    return [response.status, (await response.json() as { code?: string }).code];
  };
  // Blanks: a text as long as this would be too long for the content rules.
  const sized = (bytes: number) => JSON.stringify({ x: "x" }).padEnd(bytes);
  for (const [path, most] of [["community/posts", 64], [`chats/${id}/messages`, 64], ["agent/likes", 64], ["companion-imports/letter-request", 64], [`companion-imports/${id}/approve`, 64], ["agent/chat/reply", 160],
    [`chats/${id}/voice`, 1024], ["voices", 1024], ["companion-imports", 1024], ["companion-imports/letter", 1024],
    ["companion-imports/chat-log", 4608], ["companion-imports/ai-chat", 4608], ["chat-logs/speakers/?x=1", 4608]] as const) {
    assert.notEqual((await post(path, sized(most * KB)))[0], 413, path);
    assert.deepEqual(await post(path, sized(most * KB + 1)), [413, "REQUEST_TOO_LARGE"], path);
  }
  assert.equal((await post("voices", sized(64 * KB + 1), "good", "PUT"))[0], 413, "with POST alone");
  // The longest that is written by hand, as emoji and escaped: it is the route that answers (this session has no chat).
  const fields = Object.fromEntries(["identitySummary", "personaTraits", "speakingStyle", "values", "boundaries", "aspirations", "dialogueExamples"].map(key => [key, "😀".repeat(key === "dialogueExamples" ? 1_500 : 600)]));
  const persona = JSON.stringify({ version: 1, ...fields }).replace(/[\ud800-\udfff]/g, unit => `\\u${unit.charCodeAt(0).toString(16)}`);
  assert.ok(persona.length > 61_000);
  assert.notEqual((await post(`companions/${id}/persona`, persona, "good", "PUT"))[0], 413);
  // The longest reply an agent may give, written the way that takes the most room.
  const longest = Array.from({ length: 12 }, () => "好".repeat(1_999)).join("\n");
  const escaped = JSON.stringify({ id, claimId: id, body: longest.padEnd(24_000, "\n") }).replace(/好/g, "\\u597d");
  assert.ok(escaped.length > 143_000);
  assert.deepEqual(await post("agent/chat/reply", escaped, "agent"), [200, undefined]);
  assert.equal(replied[0]!.join("").length, 12 * 1_999, "all of it");
});

it("keeps one caller from filling the memory with bodies that never end, and gives the room back", async () => {
  const held = [0, 1].map(() => begin("good", "/v0/chat-logs/speakers", 4_500_000, "{"));
  for (const one of held) one.request.on("error", () => undefined);
  held.forEach(one => one.answered.catch(() => undefined));
  await new Promise(resolve => setTimeout(resolve, 100));
  const third = await begin("good", "/v0/chat-logs/speakers", 4_500_000, "{").answered;
  assert.deepEqual([third.status, third.body?.code, third.headers["retry-after"]], [429, "RATE_LIMITED", "5"]);
  assert.match(third.headers["access-control-expose-headers"] as string, /retry-after/);
  held.forEach(one => one.request.destroy());
  await new Promise(resolve => setTimeout(resolve, 100));
  const again = begin("good", "/v0/chat-logs/speakers", 4_500_000, "{");
  again.request.end("}".padStart(4_499_999));
  assert.equal((await again.answered).status, 400, "there is room once they are gone");
});

it("keeps room for others while many announce a lot and send nothing", async () => {
  const idle = Array.from({ length: 72 }, (_, n) => begin(`owner-idle-${Math.floor(n / 12)}`, "/v0/voices", 1024 * 1024, "{"));
  for (const one of idle) { one.request.on("error", () => undefined); one.answered.catch(() => undefined); }
  await new Promise(resolve => setTimeout(resolve, 100));
  const other = begin("owner-other", "/v0/chat-logs/speakers", 1024 * 1024, "{");
  other.request.end("}".padStart(1024 * 1024 - 1));
  assert.equal((await other.answered).status, 400, "read, and answered by its route");
  idle.forEach(one => one.request.destroy());
});

it("waits for only so many bodies of one caller, however short they are said to be", async () => {
  const idle = Array.from({ length: 32 }, () => begin("owner-many", "/v0/community/posts", 200, "{"));
  for (const one of idle) { one.request.on("error", () => undefined); one.answered.catch(() => undefined); }
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal((await begin("owner-many", "/v0/community/posts", 200, "{").answered).status, 429);
  assert.equal((await fetch(`http://127.0.0.1:${port}/v0/companions`, { headers: { authorization: "Bearer owner-many" } })).status, 200, "what has no body goes on");
  idle.forEach(one => one.request.destroy());
});

it("answers strangers who send without end, and stops reading what they send", async () => {
  // Bare sockets, so that what comes after the answer is seen as well.
  const send = (path: string, method = "POST") => {
    const socket = connect(port, "127.0.0.1"), piece = Buffer.alloc(64 * 1024, "a");
    let got = "", sent = 0;
    const push = (): void => { while (sent < 30_000_000 && !socket.destroyed) { sent += piece.length; if (!socket.write(piece)) { socket.once("drain", push); return; } } };
    socket.on("data", chunk => { got += chunk; }).on("error", () => undefined);
    socket.write(`${method} ${path} HTTP/1.1\r\nhost: x\r\ncontent-type: application/json\r\ncontent-length: 40000000\r\n\r\n`);
    push();
    return { answered: async () => { while (!got.includes("\r\n") && !socket.closed) await new Promise(resolve => setTimeout(resolve, 5)); return Number(got.slice(9, 12)); },
      over: new Promise<number>(resolve => { socket.once("close", () => { resolve(sent); }); }) };
  };
  const asked: [string, string, number][] = [["/v0/companions", "POST", 401], ["/mcp", "POST", 401], ["/mcp/k/cak_nobody", "POST", 413], ["/v0/companions", "OPTIONS", 204], ["/healthz", "GET", 200], ["/connector-1.tgz", "GET", 200]];
  const all = asked.map(([path, method, status]) => ({ path, status, ...send(path, method) }));
  for (const one of all) assert.equal(await one.answered(), one.status, one.path);
  for (const one of all) assert.ok(await one.over < 20_000_000, `${one.path}: the connection ended in the middle of it`);
});

const finish = (request: ReturnType<typeof begin>["request"]) => new Promise<void>((resolve, reject) => {
  if (request.destroyed) reject(new Error("The connection had ended."));
  request.once("close", () => { reject(new Error("The connection ended.")); });
  request.end("x".repeat(2_999_999), resolve);
});

it("reads a few unread bodies to their end at once, and gives the others a moment to hear their answer", async () => {
  const own = createMobileHttpServer({ resolve: async () => { throw new ApiAuthenticationError("INVALID_TOKEN"); } }, "supabase-auth");
  const at = await new Promise<number>(resolve => own.listen(0, "127.0.0.1", () => resolve((own.address() as AddressInfo).port)));
  const upload = async () => {
    const one = begin(undefined, "/v0/companions", 3_000_000, "{", "POST", at);
    assert.equal((await one.answered).status, 401, "it hears its answer in any case");
    return one.request.on("error", () => undefined);
  };
  try {
    const left = [];
    for (let n = 0; n < 4; n += 1) left.push(await upload());
    const late = await upload(), since = Date.now();
    late.write("x".repeat(2_000_000));
    while (!late.closed) await new Promise(resolve => setTimeout(resolve, 20));
    assert.ok(Date.now() - since > 1_500, `ended after ${Date.now() - since} ms`);
    for (const one of left) await finish(one);
    // Their places are free again, and so are those of callers who left in the middle.
    for (let n = 0; n < 5; n += 1) (await upload()).destroy();
    await new Promise(resolve => setTimeout(resolve, 100));
    const next = await upload();
    await new Promise(resolve => setTimeout(resolve, 2_500));
    await finish(next);
  } finally { own.closeAllConnections(); own.close(); }
});

it("lets somebody who is signed in send too much to its end before saying so, a few at once", async () => {
  const own = createMobileHttpServer({ resolve: async () => ({ ownerId: "o1", owner }) }, "supabase-auth");
  const at = await new Promise<number>(resolve => own.listen(0, "127.0.0.1", () => resolve((own.address() as AddressInfo).port)));
  // As the released apps do with a large card. An answer in the middle of it looks like no network to some phones.
  const upload = async () => {
    const request = httpRequest({ port: at, host: "127.0.0.1", path: "/v0/companion-imports", method: "POST", headers: { authorization: "Bearer good", "content-type": "application/json", "content-length": 3_000_000, expect: "100-continue" } });
    let told = false;
    const answered = new Promise<Awaited<ReturnType<typeof read>>>((resolve, reject) => { request.on("response", r => { told = true; read(r).then(resolve, reject); }).on("error", reject); });
    answered.catch(() => undefined);
    // The server has it in hand once it says to go on.
    await new Promise(resolve => { request.once("continue", resolve); request.flushHeaders(); });
    request.write("{");
    return { request, answered, told: () => told };
  };
  const pause = () => new Promise(resolve => setTimeout(resolve, 100));
  try {
    const few = [await upload(), await upload(), await upload(), await upload()];
    assert.equal((await (await upload()).answered).status, 413, "no more than that are waited for");
    assert.deepEqual(few.map(one => one.told()), [false, false, false, false]);
    // Who leaves in the middle gives the place back.
    few[0]!.request.destroy();
    for (;;) {
      const next = await upload();
      await pause();
      if (!next.told()) { few[0] = next; break; }
    }
    for (const one of few) {
      one.request.end("x".repeat(2_999_999));
      const { status, body } = await one.answered;
      assert.deepEqual([status, body?.code], [413, "REQUEST_TOO_LARGE"]);
    }
  } finally { own.closeAllConnections(); own.close(); }
});

it("lets nobody pull the connector package again and again", async () => {
  const own = createMobileHttpServer({ resolve: async () => { throw new ApiAuthenticationError("INVALID_TOKEN"); } }, "supabase-auth");
  const at = await new Promise<number>(resolve => own.listen(0, "127.0.0.1", () => resolve((own.address() as AddressInfo).port)));
  try {
    const pull = async () => { const response = await fetch(`http://127.0.0.1:${at}/connector-0.0.1.tgz`); return [response.status, (await response.arrayBuffer()).byteLength > 10_000]; };
    for (let n = 0; n < 120; n += 1) assert.deepEqual(await pull(), [200, true]);
    const refused = await fetch(`http://127.0.0.1:${at}/connector-0.0.1.tgz`);
    assert.deepEqual([refused.status, (await refused.json() as { code?: string }).code, refused.headers.has("retry-after")], [429, "RATE_LIMITED", true]);
  } finally { own.closeAllConnections(); own.close(); }
});

it("reads long exports one at a time, and answers others while they wait", async () => {
  const began: (() => void)[] = [];
  reading = () => new Promise(resolve => { began.push(() => { resolve(true); }); });
  const send = (who: string, bytes: number) => fetch(`http://127.0.0.1:${port}/v0/chat-logs/speakers`, { method: "POST", body: JSON.stringify({ text: "x".repeat(bytes) }),
    headers: { authorization: `Bearer owner-${who}`, "content-type": "application/json" } }).then(response => response.status);
  const pause = () => new Promise(resolve => setTimeout(resolve, 60));
  const until = async (count: number) => { while (began.length < count) await new Promise(resolve => setTimeout(resolve, 5)); };
  try {
    const first = send("a", 600 * 1024);
    await until(1);
    const second = send("b", 600 * 1024);
    await pause();
    const gone = new AbortController();
    const left = fetch(`http://127.0.0.1:${port}/v0/chat-logs/speakers`, { method: "POST", body: JSON.stringify({ text: "x".repeat(600 * 1024) }),
      headers: { authorization: "Bearer owner-c", "content-type": "application/json" }, signal: gone.signal }).catch(() => "hung up");
    await pause();
    assert.equal((await fetch(`http://127.0.0.1:${port}/v0/companions`, { headers: { authorization: "Bearer good" } })).status, 200);
    assert.equal(await send("a", 600 * 1024), 429, "nobody is in the line twice");
    const short = send("d", 1024);
    await until(2);
    assert.equal(began.length, 2, "a short one does not wait, the long ones do");
    began[1]!();
    await short;
    gone.abort();
    assert.equal(await left, "hung up");
    await pause();
    const back = send("c", 600 * 1024);
    assert.equal(await Promise.race([back, pause()]), undefined, "it may come again at once, and waits like the others");
    began[0]!();
    await first;
    await until(3);
    began[2]!();
    await second;
    await until(4);
    began[3]!();
    assert.equal(await back, 400);
    const last = send("e", 600 * 1024);
    await until(5);
    began[4]!();
    await last;
    assert.equal(began.length, 5, "who hung up was passed over, and the line went on");
  } finally {
    reading = async () => true;
  }
});

it("lets go of a caller who hangs up before they are known", async () => {
  const socket = connect(port, "127.0.0.1");
  socket.write(`POST /v0/chat-logs/speakers HTTP/1.1\r\nhost: x\r\nauthorization: Bearer slow\r\ncontent-length: 10\r\n\r\n{`);
  while (waiting === undefined) await new Promise(resolve => setTimeout(resolve, 5));
  socket.destroy();
  await new Promise(resolve => setTimeout(resolve, 50));
  waiting();
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal((await fetch(`http://127.0.0.1:${port}/healthz`)).status, 200);
});

it("answers an address that is none with a 400, and leaves no line in the log", async () => {
  const logged: unknown[] = [], error = console.error;
  console.error = (...line: unknown[]) => { logged.push(line); };
  try {
    const answer = await begin(undefined, "//", undefined, "", "GET").answered;
    assert.deepEqual([answer.status, answer.body?.code, logged], [400, "INVALID_REQUEST", []]);
  } finally {
    console.error = error;
  }
});

it("packs an answer worth it for whoever takes gzip, and leaves audio and short ones alone", async () => {
  const ask = async (encoding: string | undefined, path = "/v0/companions", headers: Record<string, string> = {}) => {
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      httpRequest({ port, host: "127.0.0.1", path, headers: { authorization: "Bearer good", ...(encoding === undefined ? {} : { "accept-encoding": encoding }), ...headers } }, resolve).on("error", reject).end();
    });
    const chunks: Buffer[] = [];
    for await (const chunk of response) chunks.push(chunk as Buffer);
    const bytes = Buffer.concat(chunks), packed = response.headers["content-encoding"] === "gzip";
    return { packed, bytes: bytes.length, body: JSON.parse((packed ? gunzipSync(bytes) : bytes).toString()) as unknown, vary: response.headers.vary, type: response.headers["content-type"] };
  };
  const items = Array.from({ length: 200 }, (_, i) => ({ id: i, body: `今天也想你了，第 ${i} 次` }));
  companions = () => items;
  try {
    const plain = await ask(undefined), packed = await ask("br, gzip;q=0.8");
    assert.deepEqual([plain.packed, plain.body, plain.vary, packed.packed, packed.body, packed.vary, packed.type], [false, { items }, "accept-encoding", true, { items }, "accept-encoding", "application/json"]);
    assert.ok(packed.bytes * 3 < plain.bytes, `${plain.bytes} -> ${packed.bytes}`);
    for (const refused of ["br", "gzip;q=0", "x-gzip", "GZIP ; q=0.000"]) assert.equal((await ask(refused)).packed, false, refused);
    assert.deepEqual(await (await fetch(`http://127.0.0.1:${port}/v0/companions`, { headers: { authorization: "Bearer good" } })).json(), { items }, "fetch reads it by itself");
    companions = () => [];
    assert.deepEqual(await ask("gzip"), { packed: false, bytes: 12, body: { items: [] }, vary: undefined, type: "application/json" });
  } finally {
    companions = () => [];
  }
});

it("answers 500 for what cannot be written as JSON, says so in the log, and goes on", async () => {
  const { error } = console, lines: string[] = [], faults: string[] = [];
  console.error = (line: string) => { lines.push(line); };
  const other = createMobileHttpServer({ resolve: async () => ({ ownerId: "o1", owner }) }, "supabase-auth", undefined, undefined, false, what => faults.push(what));
  await new Promise<void>(resolve => other.listen(0, "127.0.0.1", resolve));
  const ask = async () => { const response = await fetch(`http://127.0.0.1:${(other.address() as AddressInfo).port}/v0/companions?x=1`, { headers: { authorization: "Bearer good" } }); return [response.status, await response.json()] as const; };
  companions = () => [1n];
  try {
    const [status, body] = await ask();
    const { traceId, code } = body as { traceId: string; code: string };
    assert.deepEqual([status, code, faults], [500, "TRANSPORT_ERROR", ["GET /v0/companions 500 TRANSPORT_ERROR"]]);
    const line = JSON.parse(lines[0]!) as Record<string, unknown>;
    assert.deepEqual([lines.length, line.traceId, line.route, line.kind], [1, traceId, "GET /v0/companions", "TypeError"]);
    companions = () => [];
    assert.equal((await ask())[0], 200);
  } finally {
    companions = () => [];
    console.error = error;
    other.closeAllConnections();
    other.close();
  }
});

it("gives a request two minutes to arrive, not five, and keeps a quiet connection open for as long", () => {
  assert.deepEqual([server.requestTimeout, server.headersTimeout, server.keepAliveTimeout], [120_000, 20_000, 120_000]);
});

// Last: it uses up what this address may ask without a sign-in.
it("answers /healthz and OPTIONS to anyone, however many requests came before", async () => {
  const statuses = new Set<number>();
  for (let i = 0; i < 130; i += 1) statuses.add((await fetch(`http://127.0.0.1:${port}/v0/companions`)).status);
  assert.deepEqual([...statuses], [401, 429]);
  assert.equal((await fetch(`http://127.0.0.1:${port}/healthz`)).status, 200);
  const preflight = await fetch(`http://127.0.0.1:${port}/v0/companions`, { method: "OPTIONS" });
  assert.deepEqual([preflight.status, preflight.headers.get("access-control-max-age")], [204, "7200"], "which a browser remembers, so it does not ask before every request");
  assert.equal((await fetch(`http://127.0.0.1:${port}/v0/companions`, { headers: { authorization: "Bearer good" } })).status, 200, "a good sign-in behind that address goes on");
});
