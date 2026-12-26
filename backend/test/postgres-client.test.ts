import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";
import type pg from "pg";
import { createPgPool, PgOwnerExecutor } from "../src/persistence/postgres/client.ts";
import { persistenceError } from "../src/persistence/postgres/types.ts";

const SUBJECT = "00000000-0000-0000-0000-0000000000a1";

// Records every statement and whether it went to the pool or to the checked-out client: Owner scoping
// only holds when the whole sequence runs on one connection. Statements listed in `failing` throw.
const fakePool = (failing: readonly string[] = []) => {
  const statements: { via: "pool" | "client"; text: string; values?: unknown[] }[] = [];
  let released = 0;
  const destroyed: unknown[] = [];
  const query = (via: "pool" | "client") => async (text: string, values?: unknown[]) => {
    statements.push(values === undefined ? { via, text } : { via, text, values });
    if (failing.includes(text)) throw new Error(text === MUTE ? "Query read timeout" : `${text} failed`);
    return { rows: [{ ok: true }] };
  };
  const pool = {
    query: query("pool"),
    connect: async () => ({ query: query("client"), release: (destroy?: unknown) => { released += 1; destroyed.push(destroy); } }),
  };
  return { pool: pool as unknown as pg.Pool, statements, released: () => released, destroyed };
};

/** A statement the database never answers: pg stops waiting. */
const MUTE = "select mute";
const LIMITS = "set local statement_timeout = '10s'; set local idle_in_transaction_session_timeout = '30s'; set local jit = off";
const OPEN = `begin; set local role companion_api; ${LIMITS}; select set_config('request.jwt.claim.sub','${SUBJECT}',true)`;

describe("PostgreSQL Owner executor", () => {
  it("binds the authenticated role and the Owner subject on one client inside one transaction", async () => {
    const { pool, statements, released } = fakePool();
    const result = await new PgOwnerExecutor(pool, SUBJECT).query("select * from public.list_owner_companions()", []);
    assert.deepEqual(result.rows, [{ ok: true }]);
    // Three trips: the opening is one message (so it carries no parameters), then the statement, then the commit.
    assert.deepEqual(statements, [
      { via: "client", text: OPEN },
      { via: "client", text: "select * from public.list_owner_companions()", values: [] },
      { via: "client", text: "commit" },
    ]);
    assert.equal(released(), 1);
  });

  it("takes nothing but a UUID as the subject, since it becomes part of a statement", () => {
    const { pool } = fakePool();
    for (const subject of ["", "owner", `${SUBJECT}'`, `${SUBJECT}; drop table x`, `'; select 1; --`, ` ${SUBJECT}`, `${SUBJECT}\n`]) {
      assert.throws(() => new PgOwnerExecutor(pool, subject), /must be a UUID/);
    }
    assert.doesNotThrow(() => new PgOwnerExecutor(pool, SUBJECT.toUpperCase()));
  });

  it("runs the server's own jobs as companion_api without an Owner subject", async () => {
    const { pool, statements } = fakePool();
    await new PgOwnerExecutor(pool, null).query("select public.diary_due($1,$2)", [10, true]);
    assert.deepEqual(statements.map(statement => statement.text),
      [`begin; set local role companion_api; ${LIMITS}`, "select public.diary_due($1,$2)", "commit"]);
  });

  it("logs which function was slow and for how long, answered or not, and nothing it was asked", async t => {
    const lines: unknown[] = [];
    t.mock.method(console, "log", (line: string) => lines.push(JSON.parse(line)));
    let clock = 0, takes = 0;
    t.mock.method(performance, "now", () => (clock += takes));
    const ask = (text: string, ms: number, failing: string[] = []) => { takes = ms; return new PgOwnerExecutor(fakePool(failing).pool, SUBJECT).query(text, ["私密的话"]); };
    await ask("select public.home_badges() as payload", 999);
    await ask("select public.community_read($1) as payload", 1_000);
    await assert.rejects(ask("select * from public.list_world_items($1)", 10_000.4, ["select * from public.list_world_items($1)"]));
    assert.deepEqual(lines, [{ event: "slow_statement", function: "community_read", ms: 1_000 }, { event: "slow_statement", function: "list_world_items", ms: 10_000 }]);
  });

  it("rolls back, releases the client and rethrows when a statement fails", async () => {
    const { pool, statements, released } = fakePool(["select 1"]);
    await assert.rejects(new PgOwnerExecutor(pool, SUBJECT).query("select 1", []), /select 1 failed/);
    assert.deepEqual(statements.at(-1), { via: "client", text: "rollback" });
    assert.ok(!statements.some((statement) => statement.text === "commit"));
    assert.equal(released(), 1);
  });

  it("keeps the original error and still releases the client when the rollback fails too", async () => {
    const { pool, released } = fakePool([OPEN, "rollback"]);
    await assert.rejects(
      new PgOwnerExecutor(pool, SUBJECT).query("select 1", []),
      /set local role companion_api.* failed/,
    );
    assert.equal(released(), 1);
  });

  it("throws a connection away that does not answer, without asking it for a rollback first", async () => {
    const { pool, statements, released, destroyed } = fakePool([MUTE]);
    const error = await new PgOwnerExecutor(pool, SUBJECT).query(MUTE, []).catch((thrown: unknown) => thrown);
    assert.equal(persistenceError(error).code, "DATABASE_UNAVAILABLE", "a 503, which may be tried again");
    assert.equal(statements.at(-1)!.text, MUTE);
    assert.deepEqual([released(), destroyed], [1, [true]]);
    const healthy = fakePool(["select 1"]);
    await assert.rejects(new PgOwnerExecutor(healthy.pool, SUBJECT).query("select 1", []));
    assert.deepEqual(healthy.destroyed, [false], "one that answered is used again");
  });

  it("calls a statement or a transaction stopped for its time limit, or for another one in its way, unavailable, not broken", () => {
    for (const code of ["57014", "25P03", "53300", "08006", "40P01", "40001"]) assert.equal(persistenceError(Object.assign(new Error("x"), { code })).code, "DATABASE_UNAVAILABLE", code);
    assert.equal(persistenceError(Object.assign(new Error("x"), { code: "25001" })).code, "DATABASE_ERROR");
    // What a date is refused for: none, no such day, an offset or a year out of range.
    for (const code of ["22007", "22008", "22009"]) assert.equal(persistenceError(Object.assign(new Error("x"), { code })).code, "INVALID_INPUT", code);
  });

  it("runs three statements of one Owner at once, over all their requests; the others wait their turn and hold up nobody else", async () => {
    const running: { text: string; end: (error?: Error) => void }[] = [];
    const pool = { connect: async () => ({ release: () => undefined,
      query: (text: string, values?: unknown[]) => values === undefined ? Promise.resolve({ rows: [] })
        : new Promise((resolve, reject) => { running.push({ text, end: error => error ? reject(error) : resolve({ rows: [] }) }); }) }) } as unknown as pg.Pool;
    const settled = () => new Promise(resolve => setImmediate(resolve));
    // A request each, and so an executor each; the subject is the same person however it is written.
    const ask = (text: string, subject: string | null = SUBJECT) => new PgOwnerExecutor(pool, subject).query(text, []);
    const mine = ["1", "2", "3", "4", "5"].map((text, i) => ask(text, i % 2 ? SUBJECT : SUBJECT.toUpperCase()).catch((error: Error) => error.message));
    const other = ask("another Owner's", "00000000-0000-0000-0000-0000000000a2"), server = [6, 7, 8, 9].map(n => ask(`the server's ${n}`, null));
    await settled();
    assert.deepEqual(running.map(one => one.text).sort(), ["1", "2", "3", "another Owner's", "the server's 6", "the server's 7", "the server's 8", "the server's 9"]);
    running.find(one => one.text === "2")!.end(new Error("failed"));
    await settled();
    assert.deepEqual(running.slice(8).map(one => one.text), ["4"], "one that failed gives its place on too, to the one that waited longest");
    for (const one of running) one.end();
    await settled();
    running.at(-1)!.end();
    assert.deepEqual([(await Promise.all(mine))[1], running.at(-1)!.text], ["failed", "5"]);
    await Promise.all([other, ...server]);

    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      const held = ["a", "b", "c"].map(text => ask(text));
      const late = ask("d").catch((error: unknown) => persistenceError(error).code), next = ask("e");
      await settled();
      mock.timers.tick(4_999);
      running.find(one => one.text === "a")!.end();
      await settled();
      assert.equal(running.at(-1)!.text, "d", "in time");
      const tooLate = ask("f").catch((error: unknown) => persistenceError(error).code);
      const last = next.catch((error: unknown) => persistenceError(error).code);
      mock.timers.tick(5_000);
      assert.deepEqual([await last, await tooLate], ["DATABASE_UNAVAILABLE", "DATABASE_UNAVAILABLE"], "a 503 after five seconds, like a full pool");
      for (const one of running) one.end();
      await Promise.all([...held, late]);
      const again = ask("g");
      await settled();
      assert.equal(running.at(-1)!.text, "g", "who gave up takes no place");
      running.at(-1)!.end();
      await again;
    } finally {
      mock.timers.reset();
    }
  });

  it("refuses an empty connection string and opens no connection eagerly", async () => {
    assert.throws(() => createPgPool(" "), /connection string is required/);
    const pool = createPgPool("postgresql://postgres@127.0.0.1:1/unused");
    assert.equal(pool.totalCount, 0);
    await pool.end();
  });
});
