import assert from "node:assert/strict";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { after, afterEach, beforeEach, it } from "node:test";
import type pg from "pg";
import { logFault } from "../src/errors/fault-log.ts";
import { mapError } from "../src/http/problem.ts";
import { MvpApiBoundary } from "../src/http/mvp-api.ts";
import { SupabaseOwnerSessionResolver } from "../src/http/supabase-owner-session.ts";
import { persistenceError } from "../src/persistence/postgres/types.ts";

const SUBJECT = "00000000-0000-4000-8000-0000000000a1", OWNER = "00000000-0000-4000-8000-0000000001a1";
/** A token as Supabase makes them, of which only the middle part is read here. */
const token = (claims: object) => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.c2lnbmF0dXJl`;

/** What the sign-in service answers next; `undefined`: it breaks the connection. */
let signIn: ((response: ServerResponse) => void) | undefined, asked = 0, drops = 0;
const service = createServer((request, response) => {
  asked += 1;
  if (drops > 0) { drops -= 1; request.socket.destroy(); return; }
  signIn!(response);
});
await new Promise<void>(resolve => service.listen(0, "127.0.0.1", resolve));
after(() => { service.closeAllConnections(); service.close(); });
const says = (status: number, body: unknown) => { signIn = response => { response.writeHead(status, { "content-type": "application/json" }).end(typeof body === "string" ? body : JSON.stringify(body)); }; };
const good = { id: SUBJECT, role: "authenticated" };

/** The database: the Owner it finds for the sign-in, when it is closed, or the error it fails with. */
let database: { owner?: string; closedAt?: string; fails?: Error } = {};
const pool = { connect: async () => ({ release: () => undefined, query: async (text: string) => {
  if (!text.startsWith("select")) return { rows: [] };
  if (database.fails) throw database.fails;
  if (text.includes("claim_owner")) return { rows: [{ id: database.owner ?? null, gate: null, legal: null }] };
  if (text.includes("owner_closing")) return { rows: [{ c: database.closedAt ? { ownerId: OWNER, closedAt: database.closedAt } : null }] };
  return { rows: [{ s: null }] };
} }) } as unknown as pg.Pool;
const api = new MvpApiBoundary({ id: () => "trace-1",
  sessions: new SupabaseOwnerSessionResolver({ pool, supabaseUrl: `http://127.0.0.1:${(service.address() as AddressInfo).port}`, publishableKey: "test-only" }) });
const as = async (bearer: string, path = "/v0/account/standing") => {
  const { status, body } = await api.handle({ method: "GET", url: path, headers: { authorization: `Bearer ${bearer}` } });
  return [status, (body as { code?: string; status?: unknown }).code ?? (body as { status?: unknown }).status];
};

let lines: string[] = [];
const { error } = console;
beforeEach(() => { lines = []; asked = 0; drops = 0; database = { owner: OWNER }; says(200, good); console.error = (line: string) => { lines.push(line); }; });
afterEach(() => { console.error = error; });
const logged = () => lines.map(line => JSON.parse(line) as Record<string, unknown>);
const pgError = (code: string, message: string, more: object = {}) => Object.assign(new Error(message), { code, ...more });

it("asks the sign-in service once more when the connection to it breaks, and only then", async () => {
  drops = 1;
  assert.deepEqual([await as("t"), asked, lines], [[200, "ACTIVE"], 2, []]);
  drops = 2; asked = 0;
  assert.deepEqual([await as("t"), asked], [[503, "SERVICE_UNAVAILABLE"], 2]);
  assert.match(String(logged()[0]!.message), /^fetch failed: /, "why, in the log");
  says(500, "<html>"); asked = 0;
  assert.deepEqual([await as("t"), asked], [[503, "SERVICE_UNAVAILABLE"], 1], "an answer is an answer");
});

it("ends a sign-in only on the sign-in service's own word, not when it refuses the server itself", async () => {
  for (const [status, body] of [[403, { code: 403, error_code: "bad_jwt", msg: "invalid JWT" }], [401, { code: 401, error_code: "no_authorization", msg: "x" }],
    [403, { code: 403, msg: "invalid JWT" }], [403, { code: "user_not_found", message: "x" }]] as const) {
    says(status, body);
    assert.deepEqual(await as("t"), [401, "INVALID_TOKEN"], JSON.stringify(body));
  }
  assert.deepEqual(lines, []);
  const bearer = token({ sub: SUBJECT });
  for (const [status, body] of [[401, { message: "Invalid API key", hint: "Double check it" }], [403, "<html>blocked</html>"], [403, ""]] as const) {
    says(status, body);
    assert.deepEqual(await as(bearer), [503, "SERVICE_UNAVAILABLE"], "the app keeps its sign-in and tries again");
  }
  assert.deepEqual(logged().map(line => [line.event, line.status, line.traceId, line.route, line.message]), [401, 403, 403].map(status =>
    ["api_error", 503, "trace-1", "GET /v0/account/standing", `The sign-in service answered ${status} without an error code of its own. Is SUPABASE_PUBLISHABLE_KEY right?`]));
  assert.ok(!lines.join().includes(bearer.slice(0, 20)), "never the token");
});

it("tells the other phones of a closed account that it is closed, and an open app that its sign-in is over", async () => {
  const phone = token({ sub: SUBJECT, session_id: "gone" });
  says(403, { code: 403, error_code: "session_not_found", msg: "Session from session_id claim in JWT does not exist" });
  assert.deepEqual(await as(phone), [401, "INVALID_TOKEN"], "signed out somewhere else, and that is all");
  database = { closedAt: "2026-12-24T10:00:00Z" };
  assert.deepEqual(await as(phone), [200, "CLOSED"]);
  assert.deepEqual([await as(phone, "/v0/identity-context"), await as(phone, "/v0/legal")], [[403, "FORBIDDEN"], [403, "FORBIDDEN"]], "what an app asks first when it starts: it goes on to ask for the standing");
  assert.deepEqual([await as(phone, "/v0/chats"), await as(phone, "/v0/legalx")], [[401, "INVALID_TOKEN"], [401, "INVALID_TOKEN"]]);
  assert.deepEqual(await as(token({ sub: "somebody" })), [401, "INVALID_TOKEN"], "no id to look for");
  assert.deepEqual(await as("not-a-token"), [401, "INVALID_TOKEN"]);
  // Closed, with a token Supabase still takes: as before.
  says(200, good);
  assert.deepEqual([await as(phone), await as(phone, "/v0/chats")], [[200, "CLOSED"], [403, "FORBIDDEN"]]);
  assert.deepEqual(lines, []);
});

it("says in the log why the sign-in could not be checked", async () => {
  database = { fails: pgError("42883", "function public.owner_age_gate() does not exist") };
  assert.deepEqual(await as("t", "/v0/chats?cursor=secret"), [503, "SERVICE_UNAVAILABLE"]);
  database = { fails: pgError("23503", "violates foreign key", { detail: "Key (owner_id)=(1) of a whole row", where: 'JSON data, line 1: "words"\nPL/pgSQL function public.owner_visit() line 5 at SQL statement' }) };
  await as("t", "/v0/chats/3f2504e0-4f89-41d3-9a0c-0305e82c3301");
  database = { fails: new Error("timeout exceeded when trying to connect") };
  await as("t");
  says(429, "slow down");
  await as("t");
  assert.deepEqual(logged().map(({ route, kind, code, sqlState, message }) => [route, kind, code, sqlState, message].map(value => value ?? null)), [
    ["GET /v0/chats", "PostgresPersistenceError", "DATABASE_ERROR", "42883", "function public.owner_age_gate() does not exist"],
    ["GET /v0/chats/[id]", "PostgresPersistenceError", "DATABASE_ERROR", "23503", "violates foreign key"],
    ["GET /v0/account/standing", "PostgresPersistenceError", "DATABASE_UNAVAILABLE", null, "timeout exceeded when trying to connect"],
    ["GET /v0/account/standing", "Error", null, null, "The sign-in service answered 429."]]);
  assert.equal(logged()[1]!.at, "PL/pgSQL function public.owner_visit() line 5 at SQL statement");
  assert.match(String(logged()[0]!.at), /^at (?!persistenceError)/, "whoever asked");
  assert.ok(!lines.join().includes("whole row") && !lines.join().includes("words"), "never the data");
});

it("logs a refusal by a constraint or a missing grant, and not one of our own rules", () => {
  const of = (code: string, routine: string) => { lines = []; const { status } = mapError(persistenceError(pgError(code, "x", { routine })), "t"); return [status, lines.length]; };
  assert.deepEqual([of("23514", "ExecConstraints"), of("23502", "ExecConstraints"), of("42501", "aclcheck_error")], [[400, 1], [400, 1], [403, 1]]);
  assert.deepEqual([of("23514", "exec_stmt_raise"), of("42501", "exec_stmt_raise"), of("22P02", "string_to_uuid"), of("23505", "_bt_check_unique")], [[400, 0], [403, 0], [400, 0], [409, 0]]);
  // A database that takes no writes, and a connection that broke: both may be tried again.
  assert.deepEqual([of("25006", "PreventCommandIfReadOnly"), of("EPIPE", "")], [[503, 1], [503, 1]]);
});

it("writes at most twenty lines a minute for one reason of a 503, and then says how many it left out", () => {
  const away = (now: number, message = "no connection") => logFault(new Error(message), { traceId: "t", status: 503 }, now);
  for (let i = 0; i < 25; i += 1) away(1_000);
  assert.equal(lines.length, 20);
  away(1_000, "another reason");
  assert.equal(lines.length, 21);
  away(61_000);
  assert.deepEqual([lines.length, logged().at(-1)!.leftOut], [22, 5]);
  for (let i = 0; i < 25; i += 1) logFault(new Error("ours"), { traceId: "t", status: 500 }, 1_000);
  assert.equal(lines.length, 47, "every 500 has its line");
  logFault("a word", { traceId: "t", status: 500 });
  assert.deepEqual([logged().at(-1)!.kind, logged().at(-1)!.message], ["string", "a word"]);
});
