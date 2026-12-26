/**
 * Background writing for Companions whose Owner asked for it: diary entries (autoWrite),
 * community posts (the agent settings' autoEnabled), messages in the one-to-one chat that answer
 * nobody (reminders, writing first when the Owner was away, the first word of a new Companion), and
 * the notes on a talk that has gone quiet. Each kind has a scheduler
 * of its own, so a round of one never keeps another waiting: a reminder is not late because ten
 * Companions are writing good-morning messages.
 *
 * Every round asks the database which Companions are due (public.diary_due, public.agent_auto_due,
 * public.chat_reminder_due, public.chat_reach_due and so on: opted in, interval passed, nothing running, and so on;
 * public.due_let_in leaves out the ones whose Owner the app refuses, adults only or the papers), then writes
 * them (`atOnce` at a time, `batch` a round) as their Owner, through the same code the app's own request would use. The
 * database's per-Companion lock makes concurrent writers (another server, or the app at the same
 * moment) write once. Rounds never overlap on one server.
 */
import type { SqlExecutor } from "../persistence/postgres/types.ts";
import type { ChatPort } from "./port.ts";
import { LEGAL_VERSIONS } from "../legal.ts";

export interface Due { companionId: string; subject: string }

export interface BackgroundSchedulerOptions {
  /** Runs as the API server itself (PgOwnerExecutor with no subject). */
  server: SqlExecutor;
  /** The Owner's chat port for one auth subject. */
  portFor: (subject: string) => ChatPort;
  /** The database function that lists who is due: (limit, platform) -> [{companionId, subject}]. */
  due: "diary_due" | "agent_auto_due" | "chat_reminder_due" | "chat_reach_due" | "life_due" | "memory_due" | "chat_first_word_due";
  /** Writes one, as its Owner (ChatReplies.writeDiary, writePost, reachOut and so on). */
  write: (companionId: string, port: ChatPort) => Promise<unknown>;
  /** For the log: "diary" or "community post". */
  what: string;
  /** false: the server has no platform model now, so only Companions on the Owner's own key or agent. Asked every round when it is a function. */
  platform: boolean | (() => boolean);
  /** Companions per round. */
  batch?: number;
  /** How many are written at the same time; 1 when left out. More for what has its hour, so that one slow model does not hold up the others. */
  atOnce?: number;
  log?: (message: string) => void;
}

/** Asked for more than are usually written in a round, so Owners who are not let in do not keep the others waiting. */
const DUE = 100;
/**
 * These are told themselves whom the app refuses, and answer only with what can be done now.
 */
const TOLD: ReadonlySet<BackgroundSchedulerOptions["due"]> = new Set(["chat_reminder_due", "chat_reach_due", "memory_due", "life_due", "diary_due", "agent_auto_due"]);

export class BackgroundScheduler {
  readonly #options: BackgroundSchedulerOptions;
  #running = false;
  #stopped = false;

  constructor(options: BackgroundSchedulerOptions) {
    this.#options = options;
  }

  /** One round; returns how many were attempted. Never throws. */
  async round(): Promise<number> {
    if (this.#running) return 0;
    this.#running = true;
    const { server, portFor, due, write, what, platform, batch = 10, atOnce = 1, log = console.error } = this.#options;
    let attempted = 0;
    try {
      const result = await server.query<{ payload: Due[] }>(`select public.due_let_in(public.${due}(${TOLD.has(due) ? "$1,$2,$3::jsonb" : "$1,$2"}),$3::jsonb,$4) as payload`,
        [DUE, typeof platform === "function" ? platform() : platform, LEGAL_VERSIONS, batch]);
      // One list, and each writer takes the next one from it.
      const found = result.rows[0]?.payload ?? [], list = found.values();
      if (found.length >= batch) log(`Background ${what}: ${batch} in one round, as many as it takes; the others wait for the next`);
      await Promise.all(Array.from({ length: atOnce }, async () => {
        for (const one of list) {
          if (this.#stopped) return;
          attempted += 1;
          try {
            await write(one.companionId, portFor(one.subject));
          } catch (error) {
            log(`Background ${what} for ${one.companionId} failed: ${error instanceof Error ? error.message : "unknown error"}`);
          }
        }
      }));
    } catch (error) {
      log(`Background ${what} round failed: ${error instanceof Error ? error.message : "unknown error"}`);
    } finally {
      this.#running = false;
    }
    return attempted;
  }

  /**
   * Runs a round every `everyMs`. Returns a function that stops it: what is being written now is still
   * finished (its promise resolves then), nothing further is taken up.
   */
  start(everyMs: number): () => Promise<unknown> {
    let current: Promise<unknown> = Promise.resolve();
    // A round that finds another running answers at once: it is not the one to wait for.
    const timer = setInterval(() => { if (!this.#running) current = this.round(); }, everyMs);
    timer.unref();
    return () => { this.#stopped = true; clearInterval(timer); return current; };
  }
}
