/** What the server asks of the database for owner/http.ts, the imports and the papers; postgres.ts does it. */
import type { LegalKey, LegalStatus } from "../../../contracts/legal.ts";
import type { ActiveIdentityContext, CompanionIdentity, CompanionProfile, ControlsPatch, ControlsResource, ImportReview, LifeContinuityCollection, LifeEventInboxCollection, LifeEventInboxItem, OwnerCompanionSummary, ProjectionResult, ProjectionSelection, WorldCollection } from "../../../contracts/owner.ts";
import type { ImportFinding, ImportSourceFormat, NormalizedIdentityDraft } from "../companion-import/types.ts";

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
