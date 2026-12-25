/**
 * App 崩溃 (migration 0141), against the seeded development database: a report comes in over HTTP, is
 * kept without private details, grouped with the same error of somebody else, limited to 30 a day and
 * gone after 30 days; the server's own faults are added up; the console reads both.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import pg from "pg";
import type { AppErrors } from "../src/admin/pages/safety.ts";
import { createMobileDevHttpServer } from "../src/dev/mobile-http-server.ts";
import { ServerFaults } from "../src/errors/faults.ts";
import { createPgPool, PgOwnerExecutor } from "../src/persistence/postgres/index.ts";

const connectionString = process.env.DATABASE_URL;
if (!connectionString || process.env.COMPANION_SOCIAL_DEV_DATABASE !== "1") throw Error("Disposable seeded development database required.");
const pool = createPgPool(connectionString);
const A = { owner: "00000000-0000-0000-0000-0000000001a1", subject: "00000000-0000-0000-0000-0000000000a1", token: "errors-a" };
const B = { owner: "00000000-0000-0000-0000-0000000001b1", subject: "00000000-0000-0000-0000-0000000000b1", token: "errors-b" };
const LOGINS = { boss: "errors_test_boss", amy: "errors_test_support" } as const, PASSWORD = "errors-test-only";
const code = (expected: string) => (error: unknown) => (error as { code?: string }).code === expected;
let groups = 0;
const passed = (name: string) => { groups += 1; console.log(`App errors integration ${groups}: ${name}`); };

const servers = [A, B].map(who => createMobileDevHttpServer({ pool, ownerId: who.owner, ownerSubject: who.subject, bearerToken: who.token }));
const bases = await Promise.all(servers.map(server => new Promise<string>(resolve =>
  server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)))));
async function report(who: typeof A, change: Record<string, unknown> = {}) {
  const response = await fetch(`${bases[who === A ? 0 : 1]}/v0/app-errors`, { method: "POST",
    headers: { Authorization: `Bearer ${who.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ fatal: true, message: "Cannot read property 'body' of undefined", platform: "IOS",
      stack: "at renderBubble (address at main.jsbundle:1:234)", appVersion: "1.2.0", screen: "chat", ...change }) });
  return [response.status, await response.json()];
}
const accepted = [202, { accepted: true }];
const rows = async (owner: string) => (await pool.query("select * from companion_private.app_errors where owner_id = $1 order by created_at, id", [owner])).rows;

const logins: pg.Client[] = [];
try {
  await pool.query("delete from companion_private.app_errors");
  await pool.query("delete from companion_private.server_faults");
  await pool.query(`do $$ begin
    if not exists(select 1 from pg_roles where rolname='${LOGINS.boss}') then create role ${LOGINS.boss} login password '${PASSWORD}' in role companion_admin; end if;
    if not exists(select 1 from pg_roles where rolname='${LOGINS.amy}') then create role ${LOGINS.amy} login password '${PASSWORD}' in role companion_support; end if; end $$`);
  const [boss, amy] = await Promise.all(Object.values(LOGINS).map(async user => {
    const url = new URL(connectionString);
    url.username = user; url.password = PASSWORD;
    const client = new pg.Client({ connectionString: url.href });
    await client.connect();
    logins.push(client);
    return client;
  })) as [pg.Client, pg.Client];
  const read = async (client: pg.Client) => (await client.query<{ r: AppErrors }>("select companion_admin.app_errors() as r")).rows[0]!.r;

  {
    const at = new Date(Date.now() - 3_600_000).toISOString();
    assert.deepEqual(await report(A, { at, message: `chat ${randomUUID()} of a@b.example failed` }), accepted);
    assert.deepEqual(await report(A, { at, message: `chat ${randomUUID()} of a@b.example failed` }), accepted);
    const [one, ...more] = await rows(A.owner);
    assert.deepEqual([more.length, one.message, one.stack, one.screen, one.app_version, one.platform, one.os_version, one.fatal, one.occurred_at.toISOString()],
      [0, "chat [id] of [address] failed", "at renderBubble (address at main.jsbundle:1:234)", "chat", "1.2.0", "IOS", null, true, at]);
    // A clock that is wrong: neither in the future nor older than what is kept.
    await report(A, { at: "2999-01-01T00:00:00Z", message: "future" });
    await report(A, { at: "1999-01-01T00:00:00Z", message: "past" });
    const [, future, past] = await rows(A.owner);
    assert.ok(future.occurred_at <= new Date() && past.occurred_at > new Date(Date.now() - 31 * 86_400_000));
    // A year JavaScript can write and PostgreSQL cannot read is a wrong request, there and in a cursor.
    const beyond = "+275760-09-13T00:00:00.000Z";
    assert.equal((await report(A, { at: beyond }))[0], 400);
    const page = await fetch(`${bases[0]}/v0/support?cursor=${encodeURIComponent(`${beyond}|${randomUUID()}`)}`, { headers: { Authorization: `Bearer ${A.token}` } });
    assert.equal(page.status, 400);
    passed("a report is kept once, without private details, at a time that can be");
  }

  {
    await pool.query("delete from companion_private.app_errors");
    for (const [who, change] of [[A, {}], [A, { fatal: false, appVersion: "1.3.0", message: "Cannot read property 'body' of undefined" }],
      [B, { platform: "ANDROID", screen: "home", stack: "at renderBubble (address at index.android.bundle:1:99)", osVersion: "Android 16" }],
      [A, { message: "something else" }], [A, { message: "something else" }], [A, { message: "something else" }]] as const) assert.deepEqual(await report(who, change), accepted);
    for (const client of [boss, amy]) {
      const list = await read(client);
      assert.deepEqual([list.reports, list.people, list.kinds, list.items.length], [6, 2, 2, 2]);
      const [first, second] = list.items;
      assert.deepEqual({ ...first, id: "", firstAt: "", lastAt: "" }, { id: "", message: "Cannot read property 'body' of undefined",
        stack: "at renderBubble (address at index.android.bundle:1:99)", osVersion: "Android 16", reports: 3, fatal: 2, people: 2, firstAt: "", lastAt: "",
        versions: ["1.2.0", "1.3.0"], platforms: ["ANDROID", "IOS"], screens: ["chat", "home"] }, "more people first, with the newest words");
      assert.deepEqual([second!.reports, second!.people, second!.firstAt < second!.lastAt], [3, 1, true]);
      assert.ok(!JSON.stringify(list).includes(A.owner), "never whose phone it was");
    }
    passed("the console shows one line an error, however many people, versions and places it has");
  }

  {
    await pool.query("delete from companion_private.app_errors");
    // As many as one caller may have on the way (http/limits.ts).
    const answers = await Promise.all(Array.from({ length: 32 }, (_, i) => report(A, { message: `kind ${"x".repeat(i + 1)}` })));
    assert.equal(answers.filter(([, answer]) => (answer as { accepted: boolean }).accepted).length, 30, "however many are sent together");
    assert.ok(answers.every(([status]) => status === 202));
    assert.equal((await rows(A.owner)).length, 30);
    assert.deepEqual(await report(B), accepted, "the limit is each Owner's own");
    await pool.query("update companion_private.app_errors set created_at = created_at - interval '25 hours' where owner_id = $1", [A.owner]);
    assert.deepEqual(await report(A), accepted, "a day later there is room again");
    await pool.query("update companion_private.app_errors set created_at = created_at - interval '30 days' where owner_id = $1", [A.owner]);
    assert.equal((await read(boss)).reports, 1, "past 30 days it is not shown");
    await report(B, { message: "new" });
    assert.deepEqual([(await rows(A.owner)).length, (await rows(B.owner)).length], [0, 2], "and deleted when the next one comes");
    passed("30 a day for each Owner, kept 30 days");
  }

  {
    const faults = new ServerFaults(new PgOwnerExecutor(pool, null));
    for (let round = 0; round < 2; round += 1) {
      faults.note("API", "GET /v0/chats 503 SERVICE_UNAVAILABLE");
      faults.note("API", "GET /v0/chats 503 SERVICE_UNAVAILABLE");
      faults.note("BACKGROUND", `Background diary for ${randomUUID()} failed: timeout`);
      await faults.flush();
    }
    const list = (await read(amy)).faults;
    assert.deepEqual(list.map(f => [f.source, f.what, f.times]).sort(), [["API", "GET /v0/chats 503 SERVICE_UNAVAILABLE", 4], ["BACKGROUND", "Background diary for [id] failed: timeout", 2]]);
    await pool.query("update companion_private.server_faults set day = day - 31 where source = 'API'");
    faults.note("BACKGROUND", "other");
    await faults.flush();
    assert.equal((await pool.query("select 1 from companion_private.server_faults where source = 'API'")).rowCount, 0);
    passed("the server's own faults are added up by kind and kept 30 days");
  }

  {
    const client = await pool.connect();
    try {
      for (const call of ["select public.app_error_add(repeat('a',64),true,'x',null,null,null,'IOS',null,null)", "select public.server_faults_add('[]')", "select companion_admin.app_errors()",
        "select * from companion_private.app_errors"]) {
        await client.query("begin; set local role authenticated");
        await assert.rejects(client.query(call), code("42501"), call);
        await client.query("rollback");
      }
    } finally {
      client.release();
    }
    await assert.rejects(new PgOwnerExecutor(pool, null).query("select public.app_error_add(repeat('a',64),true,'x',null,null,null,'IOS',null,null)", []), code("42501"), "no Owner, no report");
    await assert.rejects(amy.query("select * from companion_private.app_errors"), code("42501"));
    passed("only the API server writes, only the console reads");
  }
} finally {
  await Promise.all(logins.map(client => client.end()));
  for (const user of Object.values(LOGINS)) await pool.query(`drop role if exists ${user}`);
  await pool.query("delete from companion_private.app_errors");
  await pool.query("delete from companion_private.server_faults");
  await Promise.all(servers.map(server => new Promise(resolve => server.close(resolve))));
  await pool.end();
}
