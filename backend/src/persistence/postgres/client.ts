import pg from "pg";
import type { SqlExecutor, SqlResult } from "./types.ts";

// Exactly a UUID, so that it can be written into a statement's text (see PgOwnerExecutor).
const SUBJECT = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * Runs every statement as PostgreSQL role `companion_api` (everything `authenticated` has, plus the
 * RPCs that trust this server's own checks) with `request.jwt.claim.sub` bound to one Owner auth
 * subject, inside its own transaction. This is the only Owner-scoping path to the database.
 *
 * Three trips to the database for a statement: the opening (transaction, role and subject, sent as
 * one message), the statement, the commit. The database is a network away, and every trip is paid
 * on every request.
 */
export class PgOwnerExecutor implements SqlExecutor {
  readonly #pool: pg.Pool;
  readonly #open: string;

  /** subject null: the API server itself, for its own jobs (no Owner; Owner functions refuse). */
  constructor(pool: pg.Pool, subject: string | null) {
    // A message of several statements takes no parameters, so the subject is part of its text:
    // it must be a UUID and nothing else. Every caller has one (the sign-in's user id).
    if (subject !== null && !SUBJECT.test(subject)) throw new Error("The Owner subject must be a UUID.");
    this.#pool = pool;
    this.#open = subject === null ? "begin; set local role companion_api"
      : `begin; set local role companion_api; select set_config('request.jwt.claim.sub','${subject.toLowerCase()}',true)`;
  }

  async query<Row extends Record<string, unknown>>(text: string, values: readonly unknown[]): Promise<SqlResult<Row>> {
    const client = await this.#pool.connect();
    // A connection whose rollback failed is in an unknown state: destroy it instead of reusing it.
    let broken = false;
    try {
      await client.query(this.#open);
      const result = await client.query<Row>(text, [...values]);
      await client.query("commit");
      return { rows: result.rows };
    } catch (error) {
      await client.query("rollback").catch(() => { broken = true; });
      throw error;
    } finally {
      client.release(broken);
    }
  }
}

export function createPgPool(connectionString: string): pg.Pool {
  if (connectionString.trim() === "") throw new Error("PostgreSQL connection string is required.");
  // A full pool answers 503 after 5 s instead of making requests wait forever.
  // Seven connections at most: Supabase's session pooler gives one login 15, and during a deploy the
  // new server and the old one run side by side (so would a second machine).
  const pool = new pg.Pool({ connectionString, max: 7, connectionTimeoutMillis: 5_000, application_name: "companion-social" });
  // An idle connection the database drops emits "error"; without a listener that kills the process.
  pool.on("error", (error) => console.error(`PostgreSQL idle connection error: ${error.message}`));
  return pool;
}
