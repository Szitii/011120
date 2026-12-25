/** Whose a request is: the signed-in Owner (or their agent key), what they may do, and the ports that act for them. */
import type { LocalAgentChat } from "../agent/private-chat.ts";
import type { OwnerApiPort } from "../owner/port.ts";

export interface AuthenticatedOwnerSession {
  readonly ownerId: string;
  readonly owner: OwnerApiPort;
  readonly community?: import("../community/port.ts").CommunityPort;
  readonly chat?: import("../chat/port.ts").ChatPort;
  readonly billing?: import("../billing/postgres.ts").BillingPort;
  /**
   * When the password was last typed for this sign-in, in milliseconds; a refreshed token keeps
   * the time. Unknown on the dev host, whose token is fixed, and for a sign-in without a password.
   */
  readonly signedInAt?: number;
  /** The Supabase session of this sign-in (auth.sessions): one a phone, gone once it is signed out. Unknown on the dev host. */
  readonly signInId?: string;
  /**
   * Fetches this Owner's chat pictures from Storage with the sign-in of this request, for the
   * Companion's turn the request starts. Left out where there is no Storage (the dev host).
   */
  readonly pictures?: import("../chat/pictures.ts").Pictures;
  /** Deletes this Owner's chat pictures that are on no message any more (a recalled message's). Left out on the dev host. */
  readonly dropPictures?: import("../chat/pictures.ts").DropPictures;
  /**
   * Set when the Owner is suspended (migration 0095): the session may only use 意见反馈 (and so
   * appeal) and read this; everything else answers 403 ACCOUNT_SUSPENDED. CLOSED: the sign-in outlives
   * the account it closed by up to an hour; it may read this and nothing else (403 FORBIDDEN).
   */
  readonly standing?: { readonly status: "SUSPENDED"; readonly since: string; readonly reason: string | null }
    | { readonly status: "CLOSED"; readonly since: string };
  /** Set with CLOSED where the closing already ended this sign-in: all but what an app asks when it starts is answered 401. */
  readonly signedOut?: true;
  /**
   * Set while the operators' switch ADULTS_ONLY is on (migration 0131) and the Owner has given no
   * birth date (BIRTH_DATE_REQUIRED) or is under 18 by the one on file (UNDERAGE): the session may
   * only read and set the birth date, write to the team, export their data and close the account;
   * everything else answers 403 with this code. An agent key has its Owner's `standing` and `ageGate`.
   */
  readonly ageGate?: "BIRTH_DATE_REQUIRED" | "UNDERAGE";
  /**
   * Set while the operators' switch LEGAL_REQUIRED is on and the Owner has not agreed to every paper in
   * force (contracts/legal.ts): the session may only read and agree to them, and what the age gate leaves
   * open; everything else answers 403 LEGAL_CONSENT_REQUIRED.
   */
  readonly legalGate?: true;
  readonly localAgentChat?: LocalAgentChat;
  /** The content rules' records for an agent key's session; an Owner's session has them in `chat`. */
  readonly content?: import("../content/guard.ts").ContentPort;
  /** Agent keys are restricted to the operations in agent/heartbeat.ts. */
  readonly agent?: { readonly keyId: string; readonly companionId: string; readonly companionName?: string; readonly scopes: readonly string[] };
}

export interface OwnerSessionResolver {
  resolve(bearerToken: string): Promise<AuthenticatedOwnerSession>;
}

/** Whose requests a session's are: the Owner's from all their devices, or one agent key's. */
export const callerOf = (session: AuthenticatedOwnerSession): string =>
  session.agent === undefined ? session.ownerId : `agent:${session.agent.keyId}`;
