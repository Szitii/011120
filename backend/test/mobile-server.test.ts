import assert from "node:assert/strict";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { after, it } from "node:test";
import { createMobileHttpServer } from "../src/http/mobile-server.ts";
import { ApiAuthenticationError, type AuthenticatedOwnerSession, type OwnerApiPort } from "../src/http/types.ts";

const patches: unknown[] = [];
const owner = { updateControls: async (input: { patch: unknown }) => { patches.push(input.patch); return { ok: true }; }, listOwnerCompanions: async () => [], chatLogTwinOpen: async () => true } as unknown as OwnerApiPort;
const replied: (readonly string[])[] = [];
let waiting: (() => void) | undefined;
const server = createMobileHttpServer({
  resolve: async token => {
    if (token === "slow") await new Promise<void>(resolve => { waiting = resolve; });
    else if (token === "agent") {
      return { ownerId: "o1", owner, agent: { keyId: "k1", companionId: "c1", scopes: ["CHAT_REPLY"] }, localAgentChat: {
        ready: async () => undefined, claim: async () => null, reply: async (_id, _claim, _hash, bodies) => { replied.push(bodies); return true; } } };
    }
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
const begin = (token: string | undefined, path: string, length: number | undefined, first: string, method = "POST") => {
  const request = httpRequest({ port, host: "127.0.0.1", path, method, headers: { "content-type": "application/json",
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
  const sized = (bytes: number) => JSON.stringify({ x: "x".repeat(bytes - 8) });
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

it("gives a request two minutes to arrive, not five", () => {
  assert.deepEqual([server.requestTimeout, server.headersTimeout], [120_000, 20_000]);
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
