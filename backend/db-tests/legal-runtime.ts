/**
 * The papers an Owner agrees to (migration 0139, contracts/legal.ts), against the seeded development
 * database and the real API server with a stand-in for the sign-in service: agreeing, the gate the
 * operators can turn on (also for a new account's first request and for an agent's key), the export
 * and the console's count.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import pg from "pg";
import { LEGAL_DOCUMENTS, type LegalStatus } from "../../contracts/legal.ts";
import { newAgentToken } from "../src/agent/heartbeat.ts";
import { createSupabaseMobileHttpServer } from "../src/http/supabase-mobile-server.ts";
import { LEGAL_VERSIONS } from "../src/legal.ts";
import { createPgPool, PgOwnerExecutor, PostgresOwnerAdapter } from "../src/persistence/postgres/index.ts";

const connectionString = process.env.DATABASE_URL;
if (!connectionString || process.env.COMPANION_SOCIAL_DEV_DATABASE !== "1") throw Error("Disposable seeded development database required.");
const pool = createPgPool(connectionString);
const LOGIN = "legal_test_boss", PASSWORD = "legal-test-only";
const code = (expected: string) => (error: unknown) => (error as { code?: string }).code === expected;
let groups = 0;
const passed = (name: string) => { groups += 1; console.log(`Legal integration ${groups}: ${name}`); };
const setFeature = (key: string, on: boolean) => pool.query("update companion_private.feature_switches set enabled = $2 where key = $1", [key, on]);

/** The bearer token is the user's id: the stand-in says it is a good sign-in. */
const auth = createServer((request, response) => {
  const id = /^Bearer (.+)$/.exec(request.headers.authorization ?? "")?.[1];
  response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id, role: "authenticated" }));
});
const servers: Server[] = [];
const listen = (server: Server) => { servers.push(server); return new Promise<string>(resolve => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`))); };

try {
  const base = await listen(createSupabaseMobileHttpServer({ pool, supabaseUrl: await listen(auth), publishableKey: "test-only" }));
  const signUp = async () => { const id = randomUUID(); await pool.query("insert into auth.users(id) values ($1)", [id]); return id; };
  async function call<T>(token: string, path: string, method = "GET", body?: unknown) {
    const response = await fetch(`${base}/v0/${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, data: await response.json() as T & { code?: string } };
  }
  const all = LEGAL_DOCUMENTS.map(({ key, version }) => ({ key, version }));
  const accept = (token: string, documents: unknown) => call<LegalStatus>(token, "legal/accept", "PUT", { documents });

  // ---- while the switch is off: nothing asked, but it can be agreed to ----
  const ann = await signUp();
  assert.equal((await call(ann, "companions")).status, 200);
  assert.deepEqual((await call<LegalStatus>(ann, "legal")).data, { required: false, documents: all.map(d => ({ ...d, acceptedVersion: null, acceptedAt: null })) });
  const one = await accept(ann, [all[0]]);
  assert.equal(one.status, 200, JSON.stringify(one.data));
  assert.deepEqual(one.data.documents.map(d => d.acceptedVersion), [all[0]!.version, null, null]);
  const at = one.data.documents[0]!.acceptedAt!;
  assert.ok(Math.abs(Date.parse(at) - Date.now()) < 60_000);
  assert.equal((await accept(ann, [all[0]])).data.documents[0]!.acceptedAt, at, "agreeing again keeps the first time");
  for (const version of [all[1]!.version + 1, 999]) {
    const wrong = await accept(ann, [{ key: "PRIVACY", version }]);
    assert.deepEqual([wrong.status, wrong.data.code], [409, "INVALID_STATE"], "only the version in force");
  }
  assert.equal((await call<LegalStatus>(ann, "legal")).data.documents[1]!.acceptedVersion, null);
  passed("the papers: which are in force, agreed to one by one, and only in the version in force");

  // ---- switched on ----
  await setFeature("LEGAL_REQUIRED", true);
  const refused = await call(ann, "companions");
  assert.deepEqual([refused.status, refused.data.code], [403, "LEGAL_CONSENT_REQUIRED"], "two papers are still missing");
  const bob = await signUp();
  assert.equal((await call(bob, "companions")).data.code, "LEGAL_CONSENT_REQUIRED", "also on the very first request of a new account");
  for (const path of ["legal", "account/standing", "owner/birth-date", "support", "export"]) assert.equal((await call(bob, path)).status, 200, path);
  assert.equal((await call(bob, "account", "DELETE")).data.code, "SIGN_IN_AGAIN", "closing is open to them, with a fresh sign-in");
  assert.equal((await accept(bob, all)).data.required, true);
  assert.equal((await call(bob, "companions")).status, 200);
  // Nor is anything written in the background for one who has not agreed: it would send their chat to a model all the same.
  const due = [ann, bob, ann, bob].map((subject, n) => ({ companionId: `c${n}`, subject }));
  const letIn = async (limit = 10) => (await new PgOwnerExecutor(pool, null).query<{ r: { companionId: string }[] }>(
    "select public.due_let_in($1::jsonb, $2::jsonb, $3) as r", [JSON.stringify(due), LEGAL_VERSIONS, limit])).rows[0]!.r.map(d => d.companionId);
  assert.deepEqual([await letIn(), await letIn(1)], [["c1", "c3"], ["c1"]], "and they do not take the place of those who have");
  await setFeature("LEGAL_REQUIRED", false);
  assert.deepEqual(await letIn(), ["c0", "c1", "c2", "c3"]);
  await setFeature("LEGAL_REQUIRED", true);
  // Both gates: the papers come first, then the birth date.
  await setFeature("ADULTS_ONLY", true);
  assert.deepEqual(await letIn(), [], "without a birth date neither");
  assert.deepEqual([(await call(ann, "companions")).data.code, (await call(bob, "companions")).data.code], ["LEGAL_CONSENT_REQUIRED", "BIRTH_DATE_REQUIRED"]);
  await setFeature("ADULTS_ONLY", false);

  // An agent's key opens nothing its Owner is kept from.
  const seeded = { owner: "00000000-0000-0000-0000-0000000001a1", subject: "00000000-0000-0000-0000-0000000000a1", companion: "00000000-0000-0000-0000-0000000002a1" };
  const { token, hash } = newAgentToken();
  await pool.query("insert into companion_private.agent_keys(owner_id, companion_id, name, token_hash, scopes, expires_at) values ($1, $2, '协议测试', $3, '{COMMUNITY_READ}', now() + interval '1 day')",
    [seeded.owner, seeded.companion, hash]);
  // Another suite may have given this Owner a birth date.
  await pool.query("delete from companion_private.owner_birth_dates where owner_id = $1", [seeded.owner]);
  assert.deepEqual([(await call(token, "agent/capabilities")).data.code], ["LEGAL_CONSENT_REQUIRED"]);
  await new PostgresOwnerAdapter(new PgOwnerExecutor(pool, seeded.subject)).acceptLegal(LEGAL_VERSIONS);
  assert.equal((await call(token, "agent/capabilities")).status, 200);
  await setFeature("ADULTS_ONLY", true);
  assert.equal((await call(token, "agent/capabilities")).data.code, "BIRTH_DATE_REQUIRED");
  await setFeature("ADULTS_ONLY", false);
  passed("switched on: only the papers and what the age gate leaves open, for the Owner and for their agent's key");

  // ---- a new version ----
  const asBob = new PgOwnerExecutor(pool, bob);
  const gate = async (versions: Record<string, number>) => (await asBob.query<{ g: boolean }>("select public.owner_legal_gate($1::jsonb) as g", [versions])).rows[0]!.g;
  const next = { ...LEGAL_VERSIONS, PRIVACY: LEGAL_VERSIONS.PRIVACY! + 1 };
  assert.deepEqual([await gate({ ...LEGAL_VERSIONS }), await gate(next)], [false, true], "a raised version asks everyone again");
  await asBob.query("select public.legal_accept($1::jsonb, $2::jsonb)", [next, { PRIVACY: next.PRIVACY }]);
  assert.deepEqual([await gate(next), await gate({ ...LEGAL_VERSIONS })], [false, false], "and one who agreed to the newer is not asked by a server still on the older");
  const exported = (await call<{ legalAccepted: { key: string; version: number; acceptedAt: string }[]; chatLogConsents: unknown[] }>(bob, "export")).data;
  assert.deepEqual(exported.legalAccepted.map(a => `${a.key} ${a.version}`).sort(), [...all, { key: "PRIVACY", version: next.PRIVACY }].map(d => `${d.key} ${d.version}`).sort());
  assert.deepEqual(exported.chatLogConsents, []);

  // ---- who may ask, and the console ----
  const direct = await pool.connect();
  await direct.query(`begin; set local role authenticated; select set_config('request.jwt.claim.sub','${bob}',true)`);
  await assert.rejects(direct.query("select public.legal_accept('{\"TERMS\": 9}', '{\"TERMS\": 9}')"), code("42501"), "the versions are the server's to say");
  await direct.query("rollback");
  direct.release();
  await pool.query(`drop role if exists ${LOGIN}; create role ${LOGIN} login password '${PASSWORD}' in role companion_admin`);
  const url = new URL(connectionString);
  url.username = LOGIN;
  url.password = PASSWORD;
  const boss = new pg.Client({ connectionString: url.toString() });
  await boss.connect();
  const counts = (await boss.query("select companion_admin.legal($1) as r", [LEGAL_VERSIONS])).rows[0]!.r;
  await boss.end();
  assert.deepEqual([counts.required, counts.accepted], [true, { TERMS: 3, PRIVACY: 2, SENSITIVE_DATA: 2 }]);
  assert.equal(counts.owners, (await pool.query("select count(*)::int as n from public.owners where status = 'ACTIVE'")).rows[0]!.n);
  passed("a raised version asks again; the consents are in the export; the console counts who agreed to the versions in force");
} finally {
  for (const key of ["LEGAL_REQUIRED", "ADULTS_ONLY"]) await setFeature(key, false).catch(() => undefined);
  await pool.query("delete from companion_private.agent_keys where name = '协议测试'").catch(() => undefined);
  await pool.query(`drop role if exists ${LOGIN}`).catch(() => undefined);
  for (const server of servers) { server.close(); server.closeAllConnections(); }
  await pool.end();
}
