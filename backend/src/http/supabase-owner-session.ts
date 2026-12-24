import type pg from "pg";
import { PostgresChatAdapter } from "../chat/postgres.ts";
import { PostgresCommunityAdapter } from "../community/postgres.ts";
import { PostgresOwnerAdapter } from "../persistence/postgres/adapter.ts";
import { PgOwnerExecutor } from "../persistence/postgres/client.ts";
import { ApiAuthenticationError, OwnerSessionError, type AuthenticatedOwnerSession, type OwnerSessionResolver } from "./types.ts";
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
  try {
    const claims = JSON.parse(Buffer.from(bearerToken.split(".")[1] ?? "", "base64url").toString("utf8")) as { amr?: unknown };
    const times = (Array.isArray(claims.amr) ? claims.amr : []).flatMap((entry: unknown) => {
      const { method, timestamp } = (entry ?? {}) as { method?: unknown; timestamp?: unknown };
      return method === "password" && typeof timestamp === "number" && Number.isFinite(timestamp) ? [timestamp * 1000] : [];
    });
    return times.length === 0 ? undefined : Math.max(...times);
  } catch {
    return undefined;
  }
}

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
    const subject = await this.#verifySubject(bearerToken);
    const executor = new PgOwnerExecutor(this.#pool, subject);
    // Creates the Owner on first sign-in; null means the account exists but is not ACTIVE.
    // With it, in the same round trip: whether adults-only and the papers in force let this Owner in (the Owner is
    // claimed first), and that they are here today (what is written for them in the background stops when they stay away).
    const result = await executor.query<{ id: string | null; gate: "BIRTH_DATE_REQUIRED" | "UNDERAGE" | null; legal: boolean | null }>(
      `select o.id, case when o.id is not null then public.owner_age_gate() end as gate,
        case when o.id is not null then public.owner_legal_gate($1::jsonb) end as legal,
        case when o.id is not null then public.owner_visit() end as visit from (select public.claim_owner() as id offset 0) o`,
      [LEGAL_VERSIONS],
    ).catch(() => { throw new OwnerSessionError("SERVICE_UNAVAILABLE"); });
    const ownerId = result.rows[0]?.id, ageGate = result.rows[0]?.gate, legalGate = result.rows[0]?.legal === true;
    if (!ownerId) {
      // A suspended Owner may still use 意见反馈 (to appeal) and learn why: a session for that alone.
      const standing = (await executor.query<{ s: { ownerId: string; since: string; reason: string | null } | null }>(
        "select public.owner_standing() as s", []).catch(() => { throw new OwnerSessionError("SERVICE_UNAVAILABLE"); })).rows[0]?.s;
      if (!standing) {
        // Closed a moment ago, on this phone or another: the token outlives the account a little.
        const closing = (await executor.query<{ c: { ownerId: string; closedAt: string; purgeAfter: string | null } | null }>(
          "select public.owner_closing() as c", []).catch(() => { throw new OwnerSessionError("SERVICE_UNAVAILABLE"); })).rows[0]?.c;
        if (!closing) throw new OwnerSessionError("FORBIDDEN");
        return { ownerId: closing.ownerId, standing: { status: "CLOSED", since: closing.closedAt, purgeAfter: closing.purgeAfter },
          owner: new PostgresOwnerAdapter(executor) };
      }
      return { ownerId: standing.ownerId, standing: { status: "SUSPENDED", since: standing.since, reason: standing.reason },
        owner: new PostgresOwnerAdapter(executor), chat: new PostgresChatAdapter(executor) };
    }
    const at = signedInAt(bearerToken);
    return {
      ownerId,
      ...(ageGate ? { ageGate } : {}),
      ...(legalGate ? { legalGate } : {}),
      ...(at === undefined ? {} : { signedInAt: at }),
      owner: new PostgresOwnerAdapter(executor),
      community: new PostgresCommunityAdapter(executor),
      chat: new PostgresChatAdapter(executor),
      pictures: storagePictures(this.#project, this.#publishableKey, bearerToken),
      dropPictures: storageDropPictures(this.#project, this.#publishableKey, bearerToken),
    };
  }

  async #verifySubject(bearerToken: string): Promise<string> {
    const response = await fetch(this.#userUrl, {
      headers: { apikey: this.#publishableKey, Authorization: `Bearer ${bearerToken}` },
      redirect: "error",
      signal: AbortSignal.timeout(5_000),
    }).catch(() => { throw new OwnerSessionError("SERVICE_UNAVAILABLE"); });
    if (response.status === 401 || response.status === 403) {
      throw new ApiAuthenticationError("INVALID_TOKEN");
    }
    if (!response.ok) throw new OwnerSessionError("SERVICE_UNAVAILABLE");
    const payload: unknown = await response.json().catch(() => undefined);
    if (!payload || typeof payload !== "object") throw new OwnerSessionError("SERVICE_UNAVAILABLE");
    const user = payload as Record<string, unknown>;
    if (user.role !== "authenticated" || user.is_anonymous === true
      || typeof user.id !== "string" || !UUID.test(user.id)) {
      throw new ApiAuthenticationError("INVALID_TOKEN");
    }
    return user.id;
  }
}
