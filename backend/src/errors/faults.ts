/**
 * Counts what goes wrong on the API server itself, for the console's App 崩溃 page: answers of 500 and 503,
 * and background jobs that failed. The log has the details but keeps them for a short while only, and
 * somebody has to look; here a kind of fault is one line with a number (public.server_faults_add,
 * migration 0141).
 *
 * Faults are added up here and handed in once a minute, so a flood of them is a few rows. When the
 * database is what is broken, they wait for it.
 */
import type { SqlExecutor } from "../persistence/postgres/types.ts";
import { maskPrivate } from "./report.ts";

export type FaultSource = "API" | "BACKGROUND";

const WHAT_CHARS = 300;
/** Kinds kept while waiting; more than this many in a minute say nothing new. */
const MAX_KINDS = 200;

export class ServerFaults {
  readonly #server: SqlExecutor;
  #waiting = new Map<string, { source: FaultSource; what: string; times: number }>();

  /** `server` runs as the API server itself (PgOwnerExecutor with no subject). */
  constructor(server: SqlExecutor) {
    this.#server = server;
  }

  /**
   * `what` is one kind of fault: ids in it are masked, so the same fault of two people is one line. No
   * control characters: PostgreSQL refuses a NUL in jsonb, and one such line would hold up all the others.
   */
  note(source: FaultSource, what: string): void {
    this.#add(source, maskPrivate(what.slice(0, WHAT_CHARS * 2)).replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, WHAT_CHARS).toWellFormed() || "unknown", 1);
  }

  #add(source: FaultSource, what: string, times: number): void {
    const key = `${source} ${what}`, known = this.#waiting.get(key);
    if (known !== undefined) known.times += times;
    else if (this.#waiting.size < MAX_KINDS) this.#waiting.set(key, { source, what, times });
  }

  /** Hands in what was counted. Never throws; what could not be handed in is kept for the next time. */
  async flush(): Promise<void> {
    if (this.#waiting.size === 0) return;
    const counted = [...this.#waiting.values()];
    this.#waiting = new Map();
    try {
      await this.#server.query("select public.server_faults_add($1::jsonb)", [JSON.stringify(counted)]);
    } catch {
      for (const { source, what, times } of counted) this.#add(source, what, times);
    }
  }

  /** Hands in every `everyMs`; returns a function that stops it. */
  start(everyMs: number): () => void {
    const timer = setInterval(() => { void this.flush(); }, everyMs);
    timer.unref();
    return () => clearInterval(timer);
  }
}
