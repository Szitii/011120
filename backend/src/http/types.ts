import type { LocalAgentChat } from "../agent/private-chat.ts";
import type { LegalKey, LegalStatus } from "../../../contracts/legal.ts";
import type {
  ActiveIdentityContext, CompanionIdentity, CompanionProfile, ControlsPatch, ControlsResource, ImportReview, LifeContinuityCollection,
  LifeEventInboxCollection, LifeEventInboxItem, OwnerCompanionSummary, ProjectionResult, ProjectionSelection, WorldCollection,
} from "../../../contracts/owner.ts";
import type { ImportFinding, ImportSourceFormat, NormalizedIdentityDraft } from "../companion-import/types.ts";

export interface MvpHttpRequest {
  readonly method: string;
  readonly url: string;
  readonly headers?: Readonly<Record<string, string | undefined>>;
  readonly body?: unknown;
  /**
   * Takes the body off the wire. Called once the request has shown who it is from (`who`) and that they
   * may ask; what it gives takes the place of `body`. Left out where the body is already here.
   */
  readonly read?: (who: string) => Promise<unknown>;
  /** The network address it came from (addressOf), for the limit on requests nobody has signed. */
  readonly address?: string;
  /** Aborted when the caller hung up before it was answered: a request that waits (a long poll) stops waiting. */
  readonly gone?: AbortSignal;
}

export interface MvpHttpResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: unknown;
}

export interface OwnerApiPort {
  getIdentityContext(input?: { readonly activeSubjectKind?: "OWNER" | "COMPANION" | "SOCIAL_TWIN"; readonly activeSubjectId?: string }): Promise<ActiveIdentityContext>;
  listOwnerCompanions(): Promise<readonly OwnerCompanionSummary[]>;
  listWorldItems(limit: number, beforeCreatedAt?: string): Promise<WorldCollection>;
  listLifeContinuity(
    limit: number,
    viewer?: { readonly activeSubjectKind: "OWNER" | "COMPANION" | "SOCIAL_TWIN"; readonly activeSubjectId?: string },
    before?: { readonly occurredAt: string; readonly id: string },
  ): Promise<LifeContinuityCollection>;
  getCompanionProfile(
    companionId: string,
    viewer?: { readonly activeSubjectKind: "OWNER" | "COMPANION" | "SOCIAL_TWIN"; readonly activeSubjectId?: string },
  ): Promise<CompanionProfile | undefined>;
  listLifeEventInbox(limit: number, before?: { readonly createdAt: string; readonly id: string }): Promise<LifeEventInboxCollection>;
  acknowledgeLifeEvent(itemId: string): Promise<LifeEventInboxItem | undefined>;
  /** Marks the Owner's notices up to `before` (null: up to now) as read. */
  readLifeEventInbox(before: string | null): Promise<{ readonly read: number }>;
  getControls(companionId: string): Promise<ControlsResource | undefined>;
  updateControls(input: {
    readonly companionId: string;
    readonly ifMatch: number;
    readonly patch: ControlsPatch;
    readonly idempotencyKeyHash: string;
    readonly requestHash: string;
  }): Promise<ControlsResource | undefined>;
  createCompanionImport(input: {
    readonly rawPayload: string;
    readonly originalSha256: string;
    readonly byteLength: number;
    readonly parserVersion: string;
    readonly policyVersion: string;
    readonly sourceFormat: ImportSourceFormat;
    readonly draft: NormalizedIdentityDraft;
    readonly findings: readonly ImportFinding[];
    readonly idempotencyKeyHash: string;
    readonly requestHash: string;
    /** For a chat with a real person (分身): the version of the statement the Owner agreed to, kept with the import. */
    readonly twinStatementVersion?: number;
  }): Promise<ImportReview>;
  /** Counts, for the console, that an import of this kind (its parser version) was refused with this code. Left out by test stand-ins. */
  importRefused?(parserVersion: string, code: string): Promise<void>;
  /** The operators' switch CHAT_LOG_TWIN. */
  chatLogTwinOpen(): Promise<boolean>;
  /** The papers in force and what the Owner agreed to. */
  legalStatus(): Promise<LegalStatus>;
  /** Refused with INVALID_STATE when one of them is not the version in force. */
  acceptLegal(documents: Readonly<Partial<Record<LegalKey, number>>>): Promise<LegalStatus>;
  getCompanionImportReview(importId: string): Promise<ImportReview | undefined>;
  projectAndActivateSocialTwin(input: {
    readonly companionId: string;
    readonly sourceIdentityVersionId: string;
    readonly handle: string;
    readonly profileVisibility: "PRIVATE" | "FRIENDS" | "PUBLIC";
    readonly autonomyMode: "QUIET" | "NORMAL" | "ACTIVE" | "CUSTOM";
    readonly selections: readonly ProjectionSelection[];
    /** The public introduction the Owner wrote; "" takes it away, left out: what is public stays. */
    readonly bio?: string;
    /** Other public fields that are to be public no longer. */
    readonly remove?: readonly Exclude<ProjectionSelection["targetField"], "displayName" | "bio">[];
    readonly idempotencyKeyHash: string;
    readonly requestHash: string;
  }): Promise<ProjectionResult>;
  approveCompanionImport(input: {
    readonly importId: string;
    readonly approvedCandidateIds: readonly string[];
    readonly companionId?: string;
    readonly idempotencyKeyHash: string;
    readonly requestHash: string;
  }): Promise<CompanionIdentity>;
}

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

/** A request refused for what it is, before any route's own answer. `retryAfter`: seconds, for a 429. */
export class RequestProblem extends Error {
  readonly status: number;
  readonly code: string;
  readonly title: string;
  readonly retryAfter: number | undefined;

  constructor(status: number, code: string, title: string, retryAfter?: number) {
    super(code);
    this.name = "RequestProblem";
    this.status = status;
    this.code = code;
    this.title = title;
    this.retryAfter = retryAfter;
  }
}

export class ApiAuthenticationError extends Error {
  readonly code: "AUTHENTICATION_REQUIRED" | "INVALID_TOKEN";

  constructor(code: "AUTHENTICATION_REQUIRED" | "INVALID_TOKEN") {
    super(code);
    this.name = "ApiAuthenticationError";
    this.code = code;
  }
}

export class OwnerSessionError extends Error {
  readonly code: "FORBIDDEN" | "SERVICE_UNAVAILABLE";

  /** `cause`: why the sign-in could not be checked, for the server log alone. */
  constructor(code: "FORBIDDEN" | "SERVICE_UNAVAILABLE", cause?: unknown) {
    super(code, { cause });
    this.code = code;
    this.name = "OwnerSessionError";
  }
}

export interface ApiProblem {
  readonly type: string;
  readonly title: string;
  readonly status: number;
  readonly code: string;
  readonly messageClass: "AUTH" | "PERMISSION" | "VALIDATION" | "CONFLICT" | "RATE_LIMIT" | "AVAILABILITY" | "CAPABILITY" | "INTERNAL";
  readonly retryHint: "DO_NOT_RETRY" | "RETRY_SAME_REQUEST" | "RETRY_AFTER" | "REFRESH_AND_RETRY";
  readonly traceId: string;
}
