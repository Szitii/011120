/**
 * The platform's model keys that the operators set in the admin console, on a running API server.
 *
 * The console seals a key for this server (key-box.ts) and the database keeps it. Every half
 * minute this server reads the sealed keys, opens them and hands them to the catalog, so a key set
 * or replaced in the console is in use within that time, without a restart. A key set there goes
 * before the environment variable of the same name; taking it away brings the variable back.
 *
 * The console cannot open a key, so this server tells it what it needs to show: for each key name
 * where the key in use is from (the console, the environment, or there is none), whether a sealed
 * one could not be opened, and what the company says is left on it. That report is written when
 * something changed and every ten minutes.
 */
import type { SqlExecutor } from "../persistence/postgres/types.ts";
import type { KeyBox } from "./key-box.ts";
import type { ChatCatalog } from "./models.ts";

export interface Money { currency: string; total: number; granted: number; toppedUp: number }
/** What a company says is left with a key; `enough`: it will still take calls. */
export type Balance = { ok: true; enough: boolean; money: Money[] } | { ok: false; why: string };

type Raw = Record<string, unknown>;
const object = (v: unknown): Raw => v !== null && typeof v === "object" ? v as Raw : {};
const amount = (v: unknown) => typeof v === "string" || typeof v === "number" ? Number(v) : NaN;
/** An amount that may be missing: nothing then. (The report is stored as JSON, which has no NaN.) */
const part = (v: unknown) => Number.isFinite(amount(v)) ? amount(v) : 0;

/** How each company tells what is left. One entry per company that has a balance API. */
export const BALANCE: Readonly<Record<string, (apiKey: string, get: typeof fetch) => Promise<Balance>>> = {
  // api-docs.deepseek.com/api/get-user-balance: amounts are strings, per currency (CNY or USD).
  deepseek: async (apiKey, get) => {
    const response = await get("https://api.deepseek.com/user/balance",
      { headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" }, signal: AbortSignal.timeout(5000) });
    if (!response.ok) return { ok: false, why: `DeepSeek 回答 ${response.status}` };
    const body = object(await response.json());
    const money = (Array.isArray(body.balance_infos) ? body.balance_infos : []).map(object).map(b => ({
      currency: typeof b.currency === "string" ? b.currency : "?", total: amount(b.total_balance), granted: part(b.granted_balance),
      toppedUp: part(b.topped_up_balance) })).filter(m => Number.isFinite(m.total));
    return { ok: true, enough: body.is_available === true, money };
  },
};

/**
 * The balance of one company's key, or null when the company has no balance API. Never throws.
 * A failed request is told in words of our own: an error's own text can repeat what was sent,
 * the key included, and `why` is stored and shown.
 */
export async function balanceOf(provider: string, apiKey: string, get: typeof fetch = fetch): Promise<Balance | null> {
  const check = BALANCE[provider];
  if (check === undefined) return null;
  return check(apiKey, get).catch((error: unknown): Balance =>
    ({ ok: false, why: (error as { name?: unknown } | null)?.name === "TimeoutError" ? "厂商 5 秒内没有回答" : "连不上厂商" }));
}

/** What this server says of one key name. */
export interface KeyReport { used: "STORED" | "ENV" | "NONE"; unreadable: boolean; balance: Balance | null }

export interface ModelKeyStore {
  /** Makes the server's public half known and returns the sealed keys: [{name, sealed}]. */
  read(box: string): Promise<unknown>;
  report(report: Readonly<Record<string, KeyReport>>): Promise<void>;
}

/** The store in PostgreSQL (migration 0088). `server`: an executor that runs as the API server itself, with no Owner. */
export const postgresModelKeys = (server: SqlExecutor): ModelKeyStore => ({
  read: async box => (await server.query<{ payload: unknown }>("select public.model_keys($1) as payload", [box])).rows[0]?.payload,
  report: async report => { await server.query("select public.model_key_report($1::jsonb)", [JSON.stringify(report)]); },
});

const BALANCE_EVERY_MS = 10 * 60_000;

export class ModelKeys {
  readonly #catalog: ChatCatalog;
  readonly #box: KeyBox;
  readonly #store: ModelKeyStore;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;
  readonly #log: (message: string) => void;
  /** The last report: what it was made from, when the companies were asked for it, and whether the database has it. */
  #report: Record<string, KeyReport> = {};
  #madeFrom = "";
  #madeAt = 0;
  #written = false;
  #running = false;

  constructor(catalog: ChatCatalog, box: KeyBox, store: ModelKeyStore,
    deps: { fetch?: typeof fetch; now?: () => number; log?: (message: string) => void } = {}) {
    this.#catalog = catalog;
    this.#box = box;
    this.#store = store;
    this.#fetch = deps.fetch ?? fetch;
    this.#now = deps.now ?? Date.now;
    this.#log = deps.log ?? console.error;
  }

  /**
   * Reads the sealed keys, opens them and hands them to the catalog. Never throws: when the
   * database cannot be read the keys stay as they were. Returns what a report is made from.
   */
  async load(): Promise<{ state: string; unreadable: ReadonlySet<string> } | undefined> {
    try {
      const rows = await this.#store.read(this.#box.publicKey);
      const stored = new Map<string, string>(), unreadable = new Set<string>(), sealedAs: string[] = [];
      for (const row of Array.isArray(rows) ? rows.map(object) : []) {
        if (typeof row.name !== "string" || typeof row.sealed !== "string") continue;
        sealedAs.push(`${row.name}=${row.sealed}`);
        // Sealed for another server key (it was changed), or damaged: as if it were not there, and the console is told.
        try { stored.set(row.name, this.#box.open(row.sealed, row.name)); } catch { unreadable.add(row.name); }
      }
      this.#catalog.store(stored);
      return { state: JSON.stringify([sealedAs.sort(), this.#catalog.keyNames().map(({ name }) => this.#catalog.key(name)?.from ?? "NONE")]), unreadable };
    } catch (error) {
      this.#log(`Model keys could not be read: ${error instanceof Error ? error.message : "unknown error"}`);
      return undefined;
    }
  }

  /**
   * One pass: the keys, and then the report. The report is made anew (the companies are asked)
   * when something changed or it is ten minutes old, and written until the database has it.
   * Never throws.
   */
  async refresh(): Promise<void> {
    if (this.#running) return;
    this.#running = true;
    try {
      const read = await this.load();
      if (read === undefined) return;
      if (read.state !== this.#madeFrom || this.#now() - this.#madeAt >= BALANCE_EVERY_MS) {
        const report: Record<string, KeyReport> = {};
        await Promise.all(this.#catalog.keyNames().map(async ({ name, provider }) => {
          const key = this.#catalog.key(name);
          report[name] = { used: key?.from ?? "NONE", unreadable: read.unreadable.has(name),
            balance: key === undefined ? null : await balanceOf(provider, key.key, this.#fetch) };
        }));
        [this.#report, this.#madeFrom, this.#madeAt, this.#written] = [report, read.state, this.#now(), false];
      }
      if (this.#written) return;
      await this.#store.report(this.#report);
      this.#written = true;
    } catch (error) {
      this.#log(`Model keys could not be reported: ${error instanceof Error ? error.message : "unknown error"}`);
    } finally {
      this.#running = false;
    }
  }

  /** A pass now and one every `everyMs`; returns a function that stops it. */
  start(everyMs = 30_000): () => void {
    void this.refresh();
    const timer = setInterval(() => { void this.refresh(); }, everyMs);
    timer.unref();
    return () => clearInterval(timer);
  }
}
