/** Signing in with an agent key. */
import type pg from "pg";
import type { LocalChatDelivery } from "./private-chat.ts";
import { settingOf } from "../content/guard.ts";
import { PostgresContentAdapter } from "../content/postgres.ts";
import { randomBytes } from "node:crypto";
import { sha256 } from "../base/canonical.ts";
import { PostgresCommunityAdapter } from "../community/postgres.ts";
import { PostgresOwnerAdapter } from "../owner/postgres.ts";
import { PgOwnerExecutor } from "../persistence/postgres/client.ts";
import { LEGAL_VERSIONS } from "../legal.ts";
import { persistenceError, type SqlExecutor } from "../persistence/postgres/types.ts";
import { ApiAuthenticationError, OwnerSessionError } from "../base/http.ts";
import type { AuthenticatedOwnerSession, OwnerSessionResolver } from "../base/session.ts";

const TOKEN = /^cak_[A-Za-z0-9_-]{43}$/;

/** A new agent key: shown to the Owner once; only its hash is stored. `secret`: 32 bytes nobody can guess. */
export function newAgentToken(secret: Buffer = randomBytes(32)): { token: string; hash: string } {
  const token = `cak_${secret.toString("base64url")}`;
  return { token, hash: sha256(token) };
}

interface Resolved {
  keyId: string; ownerId: string; subject: string; companionId: string; companionName?: string | null; scopes: string[];
  ageGate?: AuthenticatedOwnerSession["ageGate"] | null; legalGate?: boolean; standing?: { since: string; reason: string | null };
}

/** Agent keys first; every other token goes to the Owner sign-in resolver. */
export class AgentKeyResolver implements OwnerSessionResolver {
  readonly #server: SqlExecutor;
  readonly #session: (key: Resolved) => Pick<AuthenticatedOwnerSession, "owner" | "community" | "content">;
  readonly #pool: pg.Pool;
  readonly #inner: OwnerSessionResolver;

  constructor(pool: pg.Pool, inner: OwnerSessionResolver) {
    this.#pool = pool;
    this.#server = new PgOwnerExecutor(pool, null);
    this.#session = ({ subject, keyId }) => {
      const executor = new PgOwnerExecutor(pool, subject);
      return { owner: new PostgresOwnerAdapter(executor), community: new PostgresCommunityAdapter(executor, keyId), content: new PostgresContentAdapter(executor) };
    };
    this.#inner = inner;
  }

  async resolve(bearerToken: string): Promise<AuthenticatedOwnerSession> {
    if (!bearerToken.startsWith("cak_")) return this.#inner.resolve(bearerToken);
    if (!TOKEN.test(bearerToken)) throw new ApiAuthenticationError("INVALID_TOKEN");
    const result = await this.#server.query<{ payload: Resolved | null }>("select public.agent_key_session($1, $2::jsonb) as payload", [sha256(bearerToken), LEGAL_VERSIONS])
      .catch((error: unknown) => { throw new OwnerSessionError("SERVICE_UNAVAILABLE", persistenceError(error)); });
    const key = result.rows[0]?.payload;
    if (!key) throw new ApiAuthenticationError("INVALID_TOKEN");
    const session = { ownerId: key.ownerId, agent: { keyId: key.keyId, companionId: key.companionId, scopes: key.scopes,
      ...(key.companionName ? { companionName: key.companionName } : {}) },
      // What keeps the Owner out keeps their agent out (MvpApiBoundary refuses both the same way).
      ...(key.ageGate ? { ageGate: key.ageGate } : {}),
      ...(key.legalGate ? { legalGate: true as const } : {}),
      ...(key.standing ? { standing: { status: "SUSPENDED" as const, since: key.standing.since, reason: key.standing.reason } } : {}) };
    if (!key.scopes.includes("CHAT_RECEIVE") && !key.scopes.includes("CHAT_REPLY")) {
      return { ...session, ...this.#session(key) };
    }
    const executor = new PgOwnerExecutor(this.#pool, key.subject);
    return { ...session, ...this.#session(key), localAgentChat: {
      async ready() {
        await executor.query("select public.local_agent_chat_ready($1)", [key.keyId])
          .catch(error => { throw persistenceError(error); });
      },
      async claim() {
        const result = await executor.query<{ payload: LocalChatDelivery | null }>(
          "select public.local_agent_claim($1) as payload", [key.keyId]).catch(error => { throw persistenceError(error); });
        return result.rows[0]?.payload ?? null;
      },
      async reply(id, claimId, hash, bodies, blocked) {
        const result = await executor.query<{ payload: { accepted: boolean } }>(
          "select public.local_agent_reply($1,$2,$3,$4,$5::text[],$6) as payload", [key.keyId, id, claimId, hash, bodies, blocked]).catch(error => { throw persistenceError(error); });
        return result.rows[0]?.payload.accepted === true;
      },
      async setting(id) {
        const result = await executor.query<{ payload: { persona: unknown; before: string | null } | null }>(
          "select public.local_agent_setting($1,$2) as payload", [key.keyId, id]).catch(error => { throw persistenceError(error); });
        const setting = result.rows[0]?.payload;
        return settingOf(setting?.persona, setting?.before ?? "");
      },
      async promptTexts() {
        return (await executor.query<{ payload: unknown }>("select public.prompt_texts() as payload", [])).rows[0]?.payload;
      },
    } };
  }
}
