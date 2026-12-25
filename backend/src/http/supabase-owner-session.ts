import type pg from "pg";
import { PostgresBillingAdapter } from "../billing/postgres.ts";
import { PostgresChatAdapter } from "../chat/postgres.ts";
import { PostgresCommunityAdapter } from "../community/postgres.ts";
import { PostgresOwnerAdapter } from "../owner/postgres.ts";
import { PgOwnerExecutor } from "../persistence/postgres/client.ts";
import { persistenceError } from "../persistence/postgres/types.ts";
import { ApiAuthenticationError, OwnerSessionError } from "../base/http.ts";
import type { AuthenticatedOwnerSession, OwnerSessionResolver } from "./types.ts";
import { storageDropPictures, storagePictures } from "../chat/pictures.ts";
import { LEGAL_VERSIONS } from "../legal.ts";

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * When the password was last typed for the sign-in behind this token, in milliseconds: the newest
 * "password" entry of the token's `amr` list. Supabase keeps that time when it refreshes a token,
 * so an old sign-in does not look new. Nothing else counts: a holder of a live session could add
 * other entries (enrolling an authenticator, a code from the mailbox) without knowing the
 * password. Read only from a token Supabase has just accepted.
 */
export function signedInAt(bearerToken: string): number | undefined {
  const { amr } = claimsOf(bearerToken);
  const times = (Array.isArray(amr) ? amr : []).flatMap((entry: unknown) => {
    const { method, timestamp } = (entry ?? {}) as { method?: unknown; timestamp?: unknown };
    return method === "password" && typeof timestamp === "number" && Number.isFinite(timestamp) ? [timestamp * 1000] : [];
  });
  return times.length === 0 ? undefined : Math.max(...times);
}

/** What a token says of itself: to be believed only once Supabase has checked its signature. */
function claimsOf(bearerToken: string): Record<string, unknown> {
  try {
    return (JSON.parse(Buffer.from(bearerToken.split(".")[1] ?? "", "base64url").toString("utf8")) ?? {}) as Record<string, unknown>;
  } catch {
    return {};
  }
}

const unavailable = (cause: unknown): never => { throw new OwnerSessionError("SERVICE_UNAVAILABLE", cause); };
const databaseFailed = (error: unknown): never => unavailable(persistenceError(error));

export class SupabaseOwnerSessionResolver implements OwnerSessionResolver {
  readonly #pool: pg.Pool;
  readonly #userUrl: URL;
  readonly #project: URL;
  readonly #publishableKey: string;

  constructor(input: { pool: pg.Pool; supabaseUrl: string; publishableKey: string }) {
    const project = new URL(input.supabaseUrl);
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(project.hostname);
    if ((project.protocol !== "https:" && !(loopback && project.protocol === "http:"))
      || project.username || project.password || !input.publishableKey.trim()) {
      throw new Error("A Supabase project URL and publishable key are required.");
    }
    this.#pool = input.pool;
    this.#project = project;
    this.#userUrl = new URL("/auth/v1/user", project);
    this.#publishableKey = input.publishableKey;
  }

  async resolve(bearerToken: string): Promise<AuthenticatedOwnerSession> {
    const { subject, signedOut } = await this.#verifySubject(bearerToken);
    const executor = new PgOwnerExecutor(this.#pool, subject);
    if (signedOut) {
      // Closing an account ends its sign-ins on every phone: the others may still learn that this is why.
      const closed = await this.#closed(executor);
      if (closed === undefined) throw new ApiAuthenticationError("INVALID_TOKEN");
      return { ...closed, signedOut };
    }
    // Creates the Owner on first sign-in; null means the account exists but is not ACTIVE.
    // With it, in the same round trip: whether adults-only and the papers in force let this Owner in (the Owner is
    // claimed first), and that they are here today (what is written for them in the background stops when they stay away).
    const result = await executor.query<{ id: string | null; gate: "BIRTH_DATE_REQUIRED" | "UNDERAGE" | null; legal: boolean | null }>(
      `select o.id, case when o.id is not null then public.owner_age_gate() end as gate,
        case when o.id is not null then public.owner_legal_gate($1::jsonb) end as legal,
        case when o.id is not null then public.owner_visit() end as visit from (select public.claim_owner() as id offset 0) o`,
      [LEGAL_VERSIONS],
    ).catch(databaseFailed);
    const ownerId = result.rows[0]?.id, ageGate = result.rows[0]?.gate, legalGate = result.rows[0]?.legal === true;
    if (!ownerId) {
      // A suspended Owner may still use 意见反馈 (to appeal) and learn why: a session for that alone.
      const standing = (await executor.query<{ s: { ownerId: string; since: string; reason: string | null } | null }>(
        "select public.owner_standing() as s", []).catch(databaseFailed)).rows[0]?.s;
      if (!standing) {
        // Closed a moment ago, on this phone or another: the token outlives the account a little.
        const closed = await this.#closed(executor);
        if (closed === undefined) throw new OwnerSessionError("FORBIDDEN");
        return closed;
      }
      return { ownerId: standing.ownerId, standing: { status: "SUSPENDED", since: standing.since, reason: standing.reason },
        owner: new PostgresOwnerAdapter(executor), chat: new PostgresChatAdapter(executor) };
    }
    const at = signedInAt(bearerToken), { session_id: signInId } = claimsOf(bearerToken);
    return {
      ownerId,
      ...(ageGate ? { ageGate } : {}),
      ...(legalGate ? { legalGate } : {}),
      ...(at === undefined ? {} : { signedInAt: at }),
      ...(typeof signInId === "string" && UUID.test(signInId) ? { signInId } : {}),
      owner: new PostgresOwnerAdapter(executor),
      community: new PostgresCommunityAdapter(executor),
      chat: new PostgresChatAdapter(executor),
      billing: new PostgresBillingAdapter(executor),
      pictures: storagePictures(this.#project, this.#publishableKey, bearerToken),
      dropPictures: storageDropPictures(this.#project, this.#publishableKey, bearerToken),
    };
  }

  /** The session of an account that was closed, which learns that and nothing else; undefined when it was not. */
  async #closed(executor: PgOwnerExecutor): Promise<AuthenticatedOwnerSession | undefined> {
    const closing = (await executor.query<{ c: { ownerId: string; closedAt: string } | null }>(
      "select public.owner_closing() as c", []).catch(databaseFailed)).rows[0]?.c;
    return closing ? { ownerId: closing.ownerId, standing: { status: "CLOSED", since: closing.closedAt }, owner: new PostgresOwnerAdapter(executor) } : undefined;
  }

  /** Who this sign-in belongs to. `signedOut`: the token is genuine, but its sign-in was ended. */
  async #verifySubject(bearerToken: string): Promise<{ subject: string; signedOut?: true }> {
    const signal = AbortSignal.timeout(5_000);
    const ask = () => fetch(this.#userUrl, {
      headers: { apikey: this.#publishableKey, Authorization: `Bearer ${bearerToken}` },
      redirect: "error",
      signal,
    });
    // A connection that breaks on the way: asked once more, within the same five seconds.
    const response = await ask().catch((error: unknown) => { if (signal.aborted) throw error; return ask(); }).catch(unavailable);
    const payload = await response.json().catch(() => undefined) as Record<string, unknown> | null | undefined;
    if (response.status === 401 || response.status === 403) {
      // Only what the sign-in service itself says of the token ends a sign-in. A wrong key of ours, or something in
      // front of the service, is refused with the same status: signing everybody out for that would help nobody.
      const code = [payload?.error_code, payload?.code].find(value => typeof value === "string");
      if (code === undefined && typeof payload?.msg !== "string") {
        unavailable(new Error(`The sign-in service answered ${response.status} without an error code of its own. Is SUPABASE_PUBLISHABLE_KEY right?`));
      }
      // It looks for the sign-in only after it has checked the signature, so the token's subject is true.
      const { sub } = code === "session_not_found" ? claimsOf(bearerToken) : {};
      if (typeof sub === "string" && UUID.test(sub)) return { subject: sub, signedOut: true };
      throw new ApiAuthenticationError("INVALID_TOKEN");
    }
    if (!response.ok) unavailable(new Error(`The sign-in service answered ${response.status}.`));
    if (!payload || typeof payload !== "object") return unavailable(new Error("The sign-in service's answer cannot be read."));
    if (payload.role !== "authenticated" || payload.is_anonymous === true
      || typeof payload.id !== "string" || !UUID.test(payload.id)) {
      throw new ApiAuthenticationError("INVALID_TOKEN");
    }
    return { subject: payload.id };
  }
}
