import type {
  IdentityKind, ActiveIdentityContext, OwnerCompanionCollection, CompanionProfile, WorldCollection,
  LifeContinuityCollection, LifeEventInboxItem, LifeEventInboxCollection, ControlsResource, ControlsPatch,
  ProjectionSelection, ProjectionResult, ChatLogSpeakersResult, ImportReview, CompanionIdentity,
} from "../../contracts/owner.ts";
export type {
  IdentityKind, ActiveIdentityContext, OwnerCompanionSummary, OwnerCompanionCollection, CompanionProfile, WorldItem,
  WorldCollection, LifeContinuityItem, LifeContinuityCollection, LifeEventInboxItem, LifeEventInboxCollection,
  ControlsResource, ControlsPatch, ProjectionSelection, ProjectionResult, ChatLogFormat, ChatLogSpeaker,
  ChatLogSpeakersResult, ImportReview, CompanionIdentity,
} from "../../contracts/owner.ts";

export type EarlierPublicField = Exclude<ProjectionSelection["targetField"], "displayName" | "bio">;

export interface ClientApi {
  readonly community?: import("./community/client.ts").CommunityClient;
  readonly diary?: import("./diary/client.ts").DiaryClient;
  readonly chat?: import("./chat/client.ts").ChatClient;
  readonly dms?: import("./dms/client.ts").DmClient;
  identityContext(input?: { kind: IdentityKind; id: string }): Promise<ActiveIdentityContext>;
  exportAccount?(): Promise<string>;
  ownerCompanions(): Promise<OwnerCompanionCollection>;
  worldItems(): Promise<WorldCollection>;
  lifeContinuity(viewer?: { kind: IdentityKind; id: string }): Promise<LifeContinuityCollection>;
  companionProfile(
    id: string,
    viewer?: { kind: IdentityKind; id: string },
  ): Promise<CompanionProfile>;
  lifeEventInbox(cursor?: NonNullable<LifeEventInboxCollection["nextCursor"]>): Promise<LifeEventInboxCollection>;
  acknowledgeLifeEvent(itemId: string): Promise<LifeEventInboxItem>;
  /** Every item up to `before`, the createdAt of the newest one shown, as the list gave it. */
  readLifeEventInbox(before: string): Promise<{ read: number }>;
  listPersonaTemplates?(): Promise<import("../../contracts/chat.ts").PersonaTemplateList>;
  getCompanionImport?(id: string): Promise<ImportReview>;
  createCompanionImport(payload: Record<string, unknown>, idempotencyKey?: string): Promise<ImportReview>;
  inspectChatLogSpeakers?(text: string): Promise<ChatLogSpeakersResult>;
  createChatLogImport?(input: { text: string; speaker: string; name?: string; consent?: true }, idempotencyKey?: string): Promise<ImportReview>;
  letterRequest?(): Promise<{ text: string }>;
  createLetterImport?(input: import("../../contracts/chat.ts").LetterImportInput, idempotencyKey?: string): Promise<ImportReview>;
  createAiChatImport?(input: import("../../contracts/chat.ts").AiChatImportInput, idempotencyKey?: string): Promise<ImportReview>;
  approveCompanionImport(importId: string, approvedCandidateIds: string[], companionId?: string, idempotencyKey?: string): Promise<CompanionIdentity>;
  projectSocialPersona(
    companionId: string,
    input: {
      sourceIdentityVersionId: string;
      handle: string;
      profileVisibility: "PRIVATE" | "FRIENDS" | "PUBLIC";
      autonomyMode: "QUIET" | "NORMAL" | "ACTIVE" | "CUSTOM";
      selections: ProjectionSelection[];
      /** 公开简介, written by the user (1 to 200 characters, null takes it away). Only for a server from 0.11.0 on. */
      bio?: string | null;
      /** What was copied from the persona once and is to be public no longer. Only for a server from 0.11.0 on. */
      remove?: EarlierPublicField[];
    },
    idempotencyKey?: string,
  ): Promise<ProjectionResult>;
  controls(companionId: string): Promise<ControlsResource>;
  updateControls(companionId: string, revision: number, patch: ControlsPatch, idempotencyKey?: string): Promise<ControlsResource>;
}

