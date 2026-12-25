/**
 * Deletes what a closed account leaves behind (migration 0139), once a person in charge decided so at the
 * console (0144); none goes by itself. A round:
 *
 *   1. asks the database which accounts were decided on and has it empty each one, a batch of rows at a time,
 *      each batch a transaction of its own: a server that stops in the middle loses nothing, and the
 *      next round (here or on another server) goes on from what is left;
 *   2. lets the evidence about accounts already emptied run out, and with it the imports nobody approved
 *      in 7 days;
 *   3. deletes the voices made for those accounts at the voice company;
 *   4. deletes the files of those accounts, and the avatars of Companions emptied by hand, in Storage. No server holds a Storage key and the Owner's
 *      own sign-in is gone, so this is done as a cleaner (MEDIA_CLEANER, a sign-in that is no Owner's)
 *      for whom the database opens a few files at a time. Without one the files wait, readable by nobody
 *      but whoever uploaded them, and the console says how many.
 *
 * The log gets the account's id and how many rows of what went, never what was in them.
 */
import { ServiceSignIn, type ReviewerAccess } from "../storage/service-sign-in.ts";
import type { SqlExecutor } from "../persistence/postgres/types.ts";

interface Step { done: boolean; counts: Record<string, number> }
interface ClosedVoice { id: string; provider: string; providerVoice: string }

export interface AccountPurgerOptions {
  /** Runs as the API server itself (PgOwnerExecutor with no subject). */
  server: SqlExecutor;
  /** Deletes files from Storage; without it they wait. */
  files?: MediaCleaner;
  /** Deletes a voice at the provider that made it; without it they wait. */
  voices?: { readonly provider: string; forget(providerVoice: string, signal: AbortSignal): Promise<void> };
  /** Rows per batch, and accounts per round. */
  rows?: number;
  accounts?: number;
  log?: (line: Record<string, unknown>) => void;
}

/** Files opened to the cleaner at a time: they are open for 10 minutes. */
const FILES = 100;

/** Deletes files as the cleaner, under the Storage rules media_trash_read and media_trash_delete. */
export class MediaCleaner {
  readonly #access: ReviewerAccess;
  readonly #fetch: typeof fetch;
  readonly #signIn: ServiceSignIn;

  constructor(access: ReviewerAccess, fetcher: typeof fetch = fetch, now: () => number = Date.now) {
    this.#access = access;
    this.#fetch = fetcher;
    this.#signIn = new ServiceSignIn(access, fetcher, now);
  }

  /** The cleaner's user id, for the database to open files to. */
  async id(): Promise<string> { return (await this.#signIn.session()).id; }

  async remove(names: readonly string[]): Promise<void> {
    const { token } = await this.#signIn.session();
    const response = await this.#fetch(`${this.#access.url}/storage/v1/object/media`, {
      method: "DELETE", headers: { apikey: this.#access.key, authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ prefixes: names }), signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`Storage answered ${response.status}`);
  }
}

export class AccountPurger {
  readonly #options: AccountPurgerOptions;
  #running = false;
  #stopped = false;

  constructor(options: AccountPurgerOptions) {
    this.#options = options;
  }

  /** One round; returns how many accounts it finished. Never throws. */
  async round(): Promise<number> {
    if (this.#running) return 0;
    this.#running = true;
    let finished = 0;
    try {
      const { rows = 500, accounts = 100 } = this.#options;
      for (const owner of await this.#ask<string[]>("select public.account_purge_due($1) as r", [accounts]) ?? []) {
        await this.#try("account_purge_failed", { ownerId: owner }, async () => {
          let step: Step | null | undefined;
          do step = await this.#ask<Step | null>("select public.account_purge_step($1,$2) as r", [owner, rows]);
          while (step?.done === false && !this.#stopped);
          if (step?.done === true) { finished += 1; this.#log({ event: "account_purged", ownerId: owner, rows: step.counts }); }
        });
        if (this.#stopped) return finished;
      }
      await this.#ask("select public.account_evidence_expire() as r", []);
      await this.#try("closed_voices_failed", {}, () => this.#forgetVoices());
      await this.#try("closed_files_failed", {}, () => this.#removeFiles());
    } catch (error) {
      this.#log({ event: "account_purge_round_failed", message: reason(error) });
    } finally {
      this.#running = false;
    }
    return finished;
  }

  /** A round now and then every `everyMs`; returns a function that stops it, whose promise resolves once the batch that is running is done. */
  start(everyMs: number): () => Promise<unknown> {
    let current: Promise<unknown> = this.round();
    const timer = setInterval(() => { if (!this.#running) current = this.round(); }, everyMs);
    timer.unref();
    return () => { this.#stopped = true; clearInterval(timer); return current; };
  }

  /** Voices of accounts being emptied, and those an Owner deleted while the company could not be told. */
  async #forgetVoices(): Promise<void> {
    const { voices } = this.#options;
    if (voices === undefined) return;
    for (const voice of await this.#ask<ClosedVoice[]>("select public.closed_voices() as r", []) ?? []) {
      if (voice.provider !== voices.provider || this.#stopped) continue;
      await this.#try("closed_voice_failed", { voice: voice.id }, async () => {
        await voices.forget(voice.providerVoice, AbortSignal.timeout(30_000));
        await this.#ask("select public.closed_voice_forgotten($1) as r", [voice.id]);
      });
    }
  }

  async #removeFiles(): Promise<void> {
    const { files } = this.#options;
    if (files === undefined) return;
    let cleaner: string | undefined, removed = 0;
    while (!this.#stopped) {
      cleaner ??= await files.id();
      const names = await this.#ask<string[]>("select public.media_trash_claim($1,$2) as r", [cleaner, FILES]) ?? [];
      if (names.length === 0) break;
      await files.remove(names);
      removed += await this.#ask<number>("select public.media_trash_done($1::text[]) as r", [names]) ?? 0;
    }
    if (removed > 0) this.#log({ event: "closed_files_removed", files: removed });
  }

  async #ask<T>(text: string, values: readonly unknown[]): Promise<T | undefined> {
    return (await this.#options.server.query<{ r: T }>(text, values)).rows[0]?.r;
  }

  /** One account, voice or kind of leftover that fails does not keep the others waiting. */
  async #try(event: string, what: Record<string, unknown>, run: () => Promise<void>): Promise<void> {
    try { await run(); } catch (error) { this.#log({ event, ...what, message: reason(error) }); }
  }

  #log(line: Record<string, unknown>): void {
    (this.#options.log ?? (entry => console.log(JSON.stringify(entry))))(line);
  }
}

/** PostgreSQL's message names tables and constraints; the values are in its detail, which is not logged. */
const reason = (error: unknown): string => (error instanceof Error ? error.message : "unknown error").slice(0, 200);
