import assert from "node:assert/strict";
import type { IncomingMessage } from "node:http";
import { it } from "node:test";
import { MvpApiBoundary } from "../src/http/mvp-api.ts";
import { addressOf, BodyRoom, RequestLimits } from "../src/http/limits.ts";
import { Buckets } from "../src/base/buckets.ts";
import { ApiAuthenticationError, OwnerSessionError, RequestProblem, type MvpHttpRequest } from "../src/base/http.ts";
import type { AuthenticatedOwnerSession } from "../src/base/session.ts";
import type { OwnerApiPort } from "../src/owner/port.ts";

const owner = (id: string): AuthenticatedOwnerSession => ({ ownerId: id, owner: { listOwnerCompanions: async () => [], chatLogTwinOpen: async () => true } as unknown as OwnerApiPort });
const limited = (seconds?: number) => (error: unknown) =>
  error instanceof RequestProblem && error.status === 429 && error.code === "RATE_LIMITED" && (seconds === undefined || error.retryAfter === seconds);

it("lets a caller make so many requests at once and more as time goes by, and forgets the longest silent first", () => {
  let now = 0;
  const buckets = new Buckets(3, 0.5, 2, () => now);
  for (let i = 0; i < 3; i += 1) buckets.take("a");
  assert.throws(() => buckets.take("a"), limited(2));
  buckets.take("b");
  now = 1_000;
  assert.throws(() => buckets.take("a"), limited(1), "half a request later");
  now = 2_000;
  buckets.take("a");
  assert.throws(() => buckets.take("a"), limited(2));
  buckets.giveBack("a");
  buckets.take("a");
  buckets.giveBack("nobody");
  now = 1_000_000;
  for (let i = 0; i < 3; i += 1) buckets.take("a");
  assert.throws(() => buckets.take("a"), limited(2), "never more than the size");
  buckets.take("c");
  buckets.take("d");
  assert.equal(buckets.callers, 2);
  buckets.take("a");
  assert.equal(buckets.callers, 2, "bounded, however many callers there are");
});

it("counts a good sign-in as its Owner's and anything else as its address's", async () => {
  const asked: string[] = [];
  const answers: Record<string, () => AuthenticatedOwnerSession> = {
    good: () => owner("o1"), tablet: () => owner("o1"), neighbour: () => owner("o2"),
    key: () => ({ ...owner("o1"), agent: { keyId: "k1", companionId: "c", scopes: [] } }),
    down: () => { throw new OwnerSessionError("SERVICE_UNAVAILABLE"); }, closed: () => { throw new OwnerSessionError("FORBIDDEN"); },
  };
  const resolve = async (token: string) => { asked.push(token); const answer = answers[token]; if (!answer) throw new ApiAuthenticationError("INVALID_TOKEN"); return answer(); };
  const limits = new RequestLimits(new Buckets(4, 0.001), new Buckets(1, 0.001), undefined, new Buckets(2, 0.001));
  const ask = (token: string | undefined, address = "1.1.1.1") => limits.session(token, address, resolve);

  // Good ones do not use up the address, one by one or at once.
  await ask("good"); await ask("good"); await ask("tablet");
  // No sign-in, and one that is refused, do: each what the address has of its kind.
  await assert.rejects(ask(undefined), { code: "AUTHENTICATION_REQUIRED" });
  await assert.rejects(ask(undefined), limited());
  await ask("neighbour");
  await assert.rejects(ask("forged-1"), { code: "INVALID_TOKEN" }, "one not seen before is still asked about");
  await assert.rejects(ask("forged-2"), { code: "INVALID_TOKEN" });
  asked.length = 0;
  await assert.rejects(ask("forged-3"), limited());
  await assert.rejects(ask("newcomer"), limited(), "after enough made-up ones somebody new behind that address waits");
  assert.deepEqual(asked, [], "and nobody is asked who they are");
  await ask("good");
  await assert.rejects(ask("good"), limited(), "the Owner's own limit, over all their devices");
  await assert.rejects(ask("tablet", "2.2.2.2"), limited(), "wherever they are");
  assert.equal((await ask("key", "3.3.3.3")).agent?.keyId, "k1", "an agent key counts for itself");
  await ask("neighbour", "3.3.3.3");
  // Not being able to check is not the caller's doing; an account that was closed is refused like any other.
  for (let i = 0; i < 3; i += 1) await assert.rejects(ask("down", "4.4.4.4"), { code: "SERVICE_UNAVAILABLE" });
  for (let i = 0; i < 2; i += 1) await assert.rejects(ask("closed", "4.4.4.4"), { code: "FORBIDDEN" });
  await assert.rejects(ask("closed", "4.4.4.4"), limited());
  // A sign-in that has run out is a stranger's from the next time on.
  delete answers.neighbour;
  await assert.rejects(ask("neighbour", "5.5.5.5"), { code: "INVALID_TOKEN" });
  await assert.rejects(ask("neighbour", "5.5.5.5"), { code: "INVALID_TOKEN" });
  await assert.rejects(ask("neighbour", "5.5.5.5"), { code: "INVALID_TOKEN" });
  await assert.rejects(ask("neighbour", "5.5.5.5"), limited());
  // Without an address (a caller inside this process) only the sign-in counts.
  await assert.rejects(limits.session("nope", undefined, resolve), { code: "INVALID_TOKEN" });
});

it("leaves the app's own polling far from the limit, for an hour and with several phones", () => {
  let now = 0;
  const callers = new Buckets(600, 10, 10_000, () => now);
  // Three phones, each waiting for a reply the whole hour: a chat every 1.5 s, the list every 4, the badges every 12, the keys every 15.
  for (now = 0; now < 3_600_000; now += 500) {
    for (const every of [1_500, 4_000, 12_000, 15_000]) if (now % every === 0) for (let phone = 0; phone < 3; phone += 1) callers.take("owner");
  }
});

it("answers 429 with the time to wait, before the body is read, and holds costly writes tighter", async () => {
  const api = new MvpApiBoundary({ sessions: { resolve: async token => owner(token) }, id: () => "t",
    limits: new RequestLimits(new Buckets(5, 0.1), new Buckets(1, 0.1), new Buckets(1, 0.05)) });
  const read: string[] = [];
  const send = (method: string, url: string, token = "o1"): Promise<{ status: number; headers: Readonly<Record<string, string>>; body: unknown }> => {
    const request: MvpHttpRequest = { method, url, address: "1.1.1.1", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      read: async who => { read.push(who); return { text: "" }; } };
    return api.handle(request);
  };
  assert.equal((await send("GET", "/v0/companions")).status, 200);
  assert.deepEqual(read, ["o1"], "read for the Owner it is from");
  assert.equal((await send("POST", "/v0/chat-logs/speakers")).status, 400);
  const refused = await send("POST", "/v0/companion-imports/chat-log");
  assert.deepEqual([refused.status, refused.headers["retry-after"], refused.headers["content-type"]], [429, "20", "application/problem+json"]);
  assert.deepEqual(refused.body, { type: "urn:companion-social:problem:rate-limited", title: "Too many requests; wait before the next one.", status: 429,
    code: "RATE_LIMITED", messageClass: "RATE_LIMIT", retryHint: "RETRY_AFTER", traceId: "t" });
  assert.equal(read.length, 2, "its body stays where it is");
  assert.equal((await send("GET", "/v0/companions")).status, 200, "anything else goes on");
  assert.equal((await send("POST", "/v0/chat-logs/speakers", "o2")).status, 400, "per caller");
});

it("holds only so much of what is being sent, over all and of one caller", () => {
  const room = new BodyRoom(100, 80 * 1024);
  const first = room.take("a", 40);
  assert.throws(() => room.take("a", 80 * 1024), limited());
  const second = room.take("b", 60);
  assert.throws(() => room.take("c", 70 * 1024), (error: unknown) => error instanceof RequestProblem && error.status === 503 && error.code === "SERVICE_UNAVAILABLE");
  assert.equal(room.held, 100);
  first(); first();
  assert.equal(room.held, 60, "given back once");
  room.take("a", 40)(); second();
  assert.equal(room.held, 0);
  // A few callers with files that never end do not keep everybody else's messages out.
  const kilobyte = 1024, full = new BodyRoom(1000 * kilobyte, 1000 * kilobyte);
  full.take("a", 1000 * kilobyte);
  full.take("b", 4 * kilobyte)();
  assert.throws(() => full.take("b", 100 * kilobyte), (error: unknown) => error instanceof RequestProblem && error.status === 503);
  assert.throws(() => full.take("a", 1), limited(), "but the caller who holds it");
});

it("takes the address from the connection, and from Fly's header only behind Fly", () => {
  const request = (remoteAddress: string | undefined, ...told: string[]) =>
    ({ socket: { remoteAddress }, headersDistinct: told.length === 0 ? {} : { "fly-client-ip": told } }) as unknown as IncomingMessage;
  assert.equal(addressOf(request("10.0.0.1", "8.8.8.8"), false), "10.0.0.1", "the caller's own words");
  assert.equal(addressOf(request("10.0.0.1", "8.8.8.8"), true), "8.8.8.8");
  assert.equal(addressOf(request("::ffff:10.0.0.1"), true), "10.0.0.1");
  for (const odd of [["8.8.8.8", "9.9.9.9"], ["8.8.8.8, 9.9.9.9"], ["nonsense"], [""]]) assert.equal(addressOf(request("10.0.0.1", ...odd), true), "10.0.0.1", odd.join("|"));
  // One line has a whole /64: every address in it is the same caller.
  assert.equal(addressOf(request("x", "2001:db8:1:2:3:4:5:6"), true), "2001:db8:1:2");
  assert.equal(addressOf(request("x", "2001:DB8:1:2::9"), true), "2001:db8:1:2");
  assert.equal(addressOf(request("x", "2001:db8::1"), true), "2001:db8:0:0");
  assert.equal(addressOf(request("::1"), false), "0:0:0:0");
  assert.equal(addressOf(request(undefined), false), "unknown");
});
