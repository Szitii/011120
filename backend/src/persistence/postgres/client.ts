import pg from "pg";
import type { SqlExecutor, SqlResult } from "./types.ts";

// Exactly a UUID, so that it can be written into a statement's text (see PgOwnerExecutor).
const SUBJECT = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * How long one statement may run before the database stops it (57014, answered as 503), and how long a
 * transaction may stand open with nothing asked of it (its locks go when it ends). Said again in every
 * transaction, as part of the message that opens it: a setting of the connection itself would be lost
 * or refused by the pooler in between, and one of the login would have to be made by hand.
 * Without jit: compiling a big plan took a second where running it takes a tenth of one.
 */
const LIMITS = "set local statement_timeout = '10s'; set local idle_in_transaction_session_timeout = '30s'; set local jit = off";
/** A statement that took this long leaves a line in the log: which function and how long, never what it was asked. */
const SLOW_MS = 1_000;
/** For an answer that never comes (a connection that died without a word): the server's own limit comes first where there is one. */
const ANSWER_WITHIN_MS = 15_000;
/** What pg says when it stopped waiting; it gives no code. */
const NO_ANSWER = "Query read timeout";

/** Connections at most: see createPgPool. */
const CONNECTIONS = 7;
/** How many of them one Owner may hold at once, over all their devices and agents: whatever they ask for, the others have the rest. */
const CONNECTIONS_OF_ONE = 3;
/** How long to wait for a connection. After that the request is answered with 503 instead of waiting forever. */
const CONNECTION_WITHIN_MS = 5_000;

/** Per pool, the Owners with a statement running: how many, and who waits for one of them to end (the longest first). */
const asking = new WeakMap<pg.Pool, Map<string, { running: number; readonly waiting: Set<() => void> }>>();

/** Waits until fewer than CONNECTIONS_OF_ONE statements of this Owner run. What it returns lets the next one in. */
async function turnOf(pool: pg.Pool, subject: string): Promise<() => void> {
  const owners = asking.get(pool) ?? new Map<string, { running: number; readonly waiting: Set<() => void> }>();
  asking.set(pool, owners);
  const mine = owners.get(subject) ?? { running: 0, waiting: new Set() };
  owners.set(subject, mine);
  if (mine.running < CONNECTIONS_OF_ONE) mine.running += 1;
  else {
    await new Promise<void>((resolve, reject) => {
      const go = (): void => { clearTimeout(timer); resolve(); };
      // Without a code, like the pool's own refusal: persistenceError calls both unavailable.
      const timer = setTimeout(() => { mine.waiting.delete(go); reject(new Error("timeout exceeded when waiting for this Owner's other statements")); }, CONNECTION_WITHIN_MS);
      mine.waiting.add(go);
    });
  }
  return () => {
    const [next] = mine.waiting;
    // The place goes on to the next one, so `running` stays as it is.
    if (next !== undefined) { mine.waiting.delete(next); next(); }
    else if ((mine.running -= 1) === 0) owners.delete(subject);
  };
}

/**
 * Runs every statement as PostgreSQL role `companion_api` (the functions in `public`, which no app
 * user's own role may call, and no table) with `request.jwt.claim.sub` bound to one Owner auth
 * subject, inside its own transaction. This is the only Owner-scoping path to the database.
 *
 * Three trips to the database for a statement: the opening (transaction, role and subject, sent as
 * one message), the statement, the commit. The database is a network away, and every trip is paid
 * on every request.
 */
export class PgOwnerExecutor implements SqlExecutor {
  readonly #pool: pg.Pool;
  readonly #open: string;
  readonly #subject: string | null;

  /** subject null: the API server itself, for its own jobs (no Owner; Owner functions refuse), which no Owner's limit holds back. */
  constructor(pool: pg.Pool, subject: string | null) {
    // A message of several statements takes no parameters, so the subject is part of its text:
    // it must be a UUID and nothing else. Every caller has one (the sign-in's user id).
    if (subject !== null && !SUBJECT.test(subject)) throw new Error("The Owner subject must be a UUID.");
    this.#pool = pool;
    this.#subject = subject?.toLowerCase() ?? null;
    this.#open = subject === null ? `begin; set local role companion_api; ${LIMITS}`
      : `begin; set local role companion_api; ${LIMITS}; select set_config('request.jwt.claim.sub','${subject.toLowerCase()}',true)`;
  }

  async query<Row extends Record<string, unknown>>(text: string, values: readonly unknown[]): Promise<SqlResult<Row>> {
    if (this.#subject === null) return this.#run(text, values);
    const done = await turnOf(this.#pool, this.#subject);
    try {
      return await this.#run<Row>(text, values);
    } finally {
      done();
    }
  }

  async #run<Row extends Record<string, unknown>>(text: string, values: readonly unknown[]): Promise<SqlResult<Row>> {
    const client = await this.#pool.connect();
    // A connection whose rollback failed, or that did not answer, is in an unknown state: destroy it instead of reusing it.
    let broken = false;
    try {
      await client.query(this.#open);
      const asked = performance.now();
      const result = await client.query<Row>(text, [...values]).finally(() => {
        const ms = Math.round(performance.now() - asked);
        if (ms >= SLOW_MS) console.log(JSON.stringify({ event: "slow_statement", function: /\bpublic\.(\w+)\(/.exec(text)?.[1] ?? null, ms }));
      });
      await client.query("commit");
      return { rows: result.rows };
    } catch (error) {
      // Behind a statement without an answer the rollback would only wait as long again.
      if (error instanceof Error && error.message === NO_ANSWER) broken = true;
      else await client.query("rollback").catch(() => { broken = true; });
      throw error;
    } finally {
      client.release(broken);
    }
  }
}

export function createPgPool(connectionString: string): pg.Pool {
  if (connectionString.trim() === "") throw new Error("PostgreSQL connection string is required.");
  // Seven connections at most: Supabase's session pooler gives one login 15, and during a deploy the
  // new server and the old one run side by side. With a second machine that is four for a moment: the
  // pooler's Pool Size is raised before one is added (docs/manual/DEPLOY.md).
  const pool = new pg.Pool({ connectionString, max: CONNECTIONS, connectionTimeoutMillis: CONNECTION_WITHIN_MS, query_timeout: ANSWER_WITHIN_MS, keepAlive: true,
    keepAliveInitialDelayMillis: 10_000, application_name: "companion-social" });
  // A connection the database drops emits "error"; without a listener that kills the process. The pool
  // listens only while one is idle. In use, the statement on it fails, and whoever asked is told that way.
  pool.on("error", (error) => console.error(`PostgreSQL idle connection error: ${error.message}`));
  pool.on("connect", (client) => { client.on("error", () => undefined); });
  return pool;
}
