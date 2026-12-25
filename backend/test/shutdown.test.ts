import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { Agent, createServer, request as httpRequest, type Server, type ServerResponse } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { BackgroundScheduler } from "../src/chat/background-scheduler.ts";
import type { ChatClaim, ChatPort } from "../src/chat/port.ts";
import { ChatReplies } from "../src/chat/replies.ts";
import { stopperOf } from "../src/http/shutdown.ts";
import type { SqlExecutor } from "../src/persistence/postgres/types.ts";

const listen = async (server: Server) => {
  await once(server.listen(0, "127.0.0.1"), "listening");
  return (server.address() as AddressInfo).port;
};
/** The status of the answer and whether the connection stays open after it, or the code of what went wrong. */
const ask = (port: number, path = "/", agent?: Agent) => new Promise<string>(resolve => {
  const sent = httpRequest({ port, host: "127.0.0.1", path, ...(agent ? { agent } : {}) }, response => {
    response.resume().once("end", () => resolve(`${response.statusCode} ${response.headers.connection}`));
  });
  sent.once("error", (error: NodeJS.ErrnoException) => resolve(error.code ?? "failed")).end();
});

it("answers the requests that are under way, lets nobody new in, and is not held up by quiet connections", async () => {
  const held = new Map<string, ServerResponse>();
  const server = createServer((request, response) => { if (request.url === "/quick") response.end("ok"); else held.set(request.url!, response); });
  const stop = stopperOf(server), port = await listen(server);
  // Three that would hold the server up: one kept open after its answer, one that never says a word, one in use that would be kept after it.
  const kept = new Agent({ keepAlive: true }), again = new Agent({ keepAlive: true });
  const silent = connect(port, "127.0.0.1").on("error", () => undefined);
  await once(silent, "connect");
  assert.deepEqual([await ask(port, "/quick", kept), await ask(port, "/quick", again)], ["200 keep-alive", "200 keep-alive"]);
  const slow = ask(port, "/slow"), late = ask(port, "/late", again);
  while (held.size < 2) await delay(5);
  const order: string[] = [];
  const stopped = stop(async () => { order.push("writing"); await delay(20); order.push("written"); }, 5_000).then(done => { order.push("stopped"); return done; });
  assert.equal(await ask(port), "ECONNREFUSED", "nobody new");
  assert.deepEqual(order, [], "the requests come first: the last thing one of them does may be to start a reply");
  held.get("/late")!.end("ok");
  assert.equal(await late, "200 close", "the caller is told not to send another one down this connection");
  held.get("/slow")!.end("ok");
  assert.equal(await slow, "200 close");
  assert.equal(await stopped, true);
  assert.deepEqual(order, ["writing", "written", "stopped"]);
  kept.destroy(); again.destroy();
});

it("waits for the work of a request whose caller has left: what was made for them is still stored", async () => {
  let begun = false, finish!: () => void;
  const model = new Promise<void>(resolve => { finish = resolve; }), order: string[] = [];
  const server = createServer(async (_, response) => { begun = true; await model; order.push("stored"); response.end("ok"); });
  const stop = stopperOf(server), port = await listen(server);
  const caller = connect(port, "127.0.0.1").on("error", () => undefined);
  caller.write("GET / HTTP/1.1\r\nhost: here\r\n\r\n");
  while (!begun) await delay(5);
  caller.destroy();
  while (await new Promise<number>(resolve => server.getConnections((_, count) => resolve(count))) > 0) await delay(5);
  const stopped = stop(async () => { order.push("writing"); }, 5_000);
  await delay(20);
  assert.deepEqual(order, []);
  finish();
  assert.deepEqual([await stopped, order], [true, ["stored", "writing"]]);
});

it("breaks off what does not end in time, and says so", async () => {
  const server = createServer(() => undefined);
  const stop = stopperOf(server), port = await listen(server);
  const stuck = ask(port);
  while (await new Promise<number>(resolve => server.getConnections((_, count) => resolve(count))) === 0) await delay(5);
  assert.equal(await stop(async () => undefined, 30), false);
  assert.equal(await stuck, "ECONNRESET");
  // The same when it is the writing that takes too long.
  const other = createServer();
  const stopOther = stopperOf(other);
  await listen(other);
  assert.equal(await stopOther(() => new Promise(() => undefined), 30), false);
});

it("finishes the reminder being written and the Owner's message that came in meanwhile, and starts no further one", async () => {
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const claim = (n: number, replyTo: ChatClaim["replyTo"]): ChatClaim => ({ chatId: id(1), replyId: id(n), claimId: id(n + 100), replyTo, optional: false, direct: false,
    companion: { companionId: id(2), displayName: "小光", identity: {}, settings: { model: null, effort: null, voice: null } as unknown as ChatClaim["companion"]["settings"] },
    members: [{ companionId: id(2), displayName: "小光" }], history: [{ companionId: null, body: "在吗", action: null, mentions: [], sentAt: "2026-12-24T10:00:00Z" }] });
  const queued = [claim(10, "REMINDER")], finished: string[] = [], begun: string[] = [];
  const port = { promptTexts: async () => ({}), claim: async () => queued.shift() ?? null, reachBegin: async (one: string) => { begun.push(one); return { status: "QUEUED", chatId: id(1) }; },
    finish: async (replyId: string, _claim: string, outcome: string) => { finished.push(`${replyId.slice(-2)} ${outcome}`); return true; } } as unknown as ChatPort;
  let answer!: () => void;
  const model = new Promise<void>(resolve => { answer = resolve; });
  const replies = new ChatReplies({ reply: async () => { await model; return { messages: ["好"] }; } });
  const scheduler = new BackgroundScheduler({ portFor: () => port, due: "chat_reminder_due", what: "reminder", platform: true, write: (one, as) => replies.reachOut(one, as),
    server: { query: async () => ({ rows: [{ payload: [{ companionId: id(2), subject: "s" }, { companionId: id(3), subject: "s" }] }] }) } as unknown as SqlExecutor });
  const server = createServer();
  const stop = stopperOf(server);
  await listen(server);
  const stopReminders = scheduler.start(5);
  while (begun.length === 0) await delay(5);
  queued.push(claim(11, "OWNER"));
  replies.kick(id(1), port); // the chat is being written already: that writer takes this turn too
  const round = stopReminders();
  const stopped = stop(() => Promise.all([replies.idle(), round]), 5_000);
  await delay(20);
  answer();
  assert.equal(await stopped, true);
  assert.deepEqual([finished, begun], [["10 SENT", "11 SENT"], [id(2)]]);
});

/** The real server, with a sign-in service that answers when the test says so and no database (none answers at port 1). `broken`: code run in it before it starts. */
async function real(broken = "") {
  let asked: ServerResponse | undefined;
  const signIn = createServer((request, response) => { if (request.url === "/auth/v1/user") asked = response; else response.end("{}"); });
  const signInPort = await listen(signIn);
  // A free port, taken and let go of.
  const probe = createServer(), port = await listen(probe);
  probe.close();
  const child = spawn(process.execPath, ["--experimental-strip-types", "--import", `data:text/javascript,${encodeURIComponent(broken)}`, "backend/src/http/supabase-mobile-server.ts"], { stdio: ["ignore", "pipe", "pipe"], env: {
    PATH: process.env.PATH!, DATABASE_URL: "postgresql://nobody@127.0.0.1:1/none", SUPABASE_URL: `http://127.0.0.1:${signInPort}`, SUPABASE_PUBLISHABLE_KEY: "test-only-public-key",
    MOBILE_API_PORT: String(port), PUSH_SCHEDULER_SECONDS: "0", ACCOUNT_PURGE_MINUTES: "0" } });
  const exited = once(child, "exit").then(([code]) => code as number | null);
  let said = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", data => { said += data; });
  while (!said.includes("listening on")) { assert.equal(child.exitCode, null, said); await delay(20); }
  return { child, port, exited, said: () => said,
    /** A request that is waiting for the sign-in service, and how to let it go on: to the database, which is not there. */
    async waiting() {
      const answer = fetch(`http://127.0.0.1:${port}/v0/chats`, { headers: { authorization: "Bearer someone" } }).then(response => response.status);
      while (asked === undefined) await delay(5);
      const held: ServerResponse = asked;
      return { answer, goOn: () => held.end(JSON.stringify({ id: "00000000-0000-4000-8000-0000000000a1", role: "authenticated" })) };
    },
    end() { child.kill("SIGKILL"); signIn.closeAllConnections(); signIn.close(); } };
}

it("goes down in order as the real server: a request waiting for the sign-in service still gets its answer", async () => {
  const server = await real();
  try {
    const { answer, goOn } = await server.waiting();
    server.child.kill("SIGTERM");
    while (await ask(server.port) !== "ECONNREFUSED") await delay(5);
    goOn();
    assert.equal(await answer, 503, "an answer, though there is no database here to ask");
    assert.equal(await server.exited, 0, server.said());
    assert.match(server.said(), /going down with everything finished, after \d+ ms/);
  } finally {
    server.end();
  }
});

it("outlives a promise nobody waited for, and after an error nobody caught answers who is waiting and makes room for a new server", async () => {
  const server = await real('process.on("SIGUSR2", () => { Promise.reject(new Error("lost")); }); process.on("SIGHUP", () => { throw new TypeError("bang"); });');
  try {
    server.child.kill("SIGUSR2");
    while (!server.said().includes("lost")) await delay(5);
    assert.match(server.said(), /"event":"server_error","status":500,"kind":"Error","message":"lost"/);
    assert.equal(await ask(server.port, "/healthz"), "503 keep-alive", "still there (and without a database)");
    const { answer, goOn } = await server.waiting();
    server.child.kill("SIGHUP");
    while (await ask(server.port) !== "ECONNREFUSED") await delay(5);
    goOn();
    assert.equal(await answer, 503);
    assert.equal(await server.exited, 1, "which tells Fly to start it again");
    assert.match(server.said(), /"kind":"TypeError","message":"bang"/);
  } finally {
    server.end();
  }
});
