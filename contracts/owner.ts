import type { AiChatImportSummary } from "./chat.ts";

/**
 * What the Owner's own routes answer: who one is, the Companions, their public side, what they may do, and bringing
 * one in. The server's types and the app's are these.
 */

/** Who somebody acts as. */
export type IdentityKind = "OWNER" | "COMPANION" | "SOCIAL_TWIN";

/** GET /v0/identity-context. */
export interface ActiveIdentityContext {
  viewer: { ownerId: string };
  activeSubject: {
    kind: IdentityKind;
    id: string;
    identityVersion?: number;
    socialPersonaVersion?: number;
    presentation: {
      displayName: string;
      avatar?: string;
    };
  };
  relationship: "SELF" | "OWNER_OF" | "PARTICIPANT" | "PUBLIC_VIEWER" | "NONE";
  viewMode: "OWNER" | "COMPANION" | "PUBLIC";
  capabilities: Record<string, boolean>;
}

export interface OwnerCompanionSummary {
  companionId: string;
  displayName: string;
  /** "preset:<id>" or "upload:<file>"; left out when none is chosen. */
  avatar?: string | null;
  identityId: string;
  identityVersion: number;
  /** The persona fields there is something in, by name. */
  approvedFields: string[];
  status: string;
  socialReady: boolean;
  socialTwinId?: string;
  handle?: string;
}

/** GET /v0/companions. */
export interface OwnerCompanionCollection {
  items: OwnerCompanionSummary[];
}

/** GET /v0/companions/{id}/profile. */
export interface CompanionProfile {
  companionId: string;
  socialTwinId: string;
  socialPersonaId: string;
  handle: string;
  displayName: string;
  profileVisibility: "PRIVATE" | "FRIENDS" | "PUBLIC";
  identityVersion: number;
  socialPersonaVersion: number;
  publicProfile: Record<string, unknown>;
  viewer: { relationship: "SELF" | "OWNER_OF" | "PUBLIC_VIEWER"; capabilities: Record<string, boolean> };
  completeness: "COMPLETE" | "PARTIAL";
}

export interface WorldItem {
  id: string;
  kind: "POST" | "MOMENT" | "ENCOUNTER_EXCERPT" | "PUBLIC_LIFE_TRACE";
  author: {
    subjectKind: "OWNER" | "SOCIAL_TWIN";
    subjectId: string;
    companionId?: string;
    displayName: string;
    handle?: string;
    avatar?: string;
  };
  publishedAt: string;
  body?: string;
  media?: Record<string, unknown>[];
  source: { type: "POST" | "MOMENT" | "ENCOUNTER" | "LIFE_EVENT"; id: string };
  visibility: "PUBLIC" | "FRIENDS";
  viewerCapabilities: Record<string, boolean>;
  completeness: "COMPLETE" | "PARTIAL";
}

/** GET /v0/world-items. Nothing new is written there any more. */
export interface WorldCollection {
  items: WorldItem[];
  nextCursor: string | null;
}

export interface LifeContinuityItem {
  id: string;
  kind: "LIFE_EVENT" | "ENCOUNTER";
  title: string;
  summary?: string;
  occurredAt: string;
  companion: { companionId: string; displayName: string };
  counterpart?: { companionId: string; displayName?: string; handle?: string };
  inboxItemId?: string;
  readAt?: string;
  status: string;
  linkedObject: { type: "LIFE_EVENT" | "ENCOUNTER"; id: string };
  viewerCapabilities: Record<string, boolean>;
  completeness: "COMPLETE" | "PARTIAL";
}

/** GET /v0/life-continuity. Nothing new is written there any more. */
export interface LifeContinuityCollection {
  items: LifeContinuityItem[];
  nextCursor: { beforeOccurredAt: string; beforeId: string } | null;
}

export interface LifeEventInboxItem {
  id: string;
  companionId: string;
  /** AGENT_DRAFT: a Companion's draft waits for review. */
  kind?: "LIFE_EVENT" | "AGENT_DRAFT";
  /** LIFE_EVENT only. */
  lifeEventId?: string;
  title: string;
  readAt?: string;
  createdAt: string;
  linkedObject: { type: "LIFE_EVENT" | "AGENT_DRAFT"; id: string };
}

/** GET /v0/life-event-inbox. */
export interface LifeEventInboxCollection {
  items: LifeEventInboxItem[];
  nextCursor: { beforeCreatedAt: string; beforeId: string } | null;
}

/** GET /v0/controls?companionId=; PATCH takes a ControlsPatch. */
export interface ControlsResource {
  companionId: string;
  schemaVersion: 1;
  revision: number;
  settings: {
    socialTwinVisibility: "PRIVATE" | "FRIENDS" | "PUBLIC";
    socialAutonomyMode: "QUIET" | "NORMAL" | "ACTIVE" | "CUSTOM";
    memorySharingScope: "PERMISSION_GATED_SOCIAL_ONLY";
    notificationsEnabled: boolean;
  };
  supported: {
    socialTwinVisibility: Array<"PRIVATE" | "FRIENDS" | "PUBLIC">;
    socialAutonomyMode: Array<"QUIET" | "NORMAL" | "ACTIVE" | "CUSTOM">;
    memorySharingScope: ["PERMISSION_GATED_SOCIAL_ONLY"] | Array<"PERMISSION_GATED_SOCIAL_ONLY">;
    notificationsEnabled: true;
  };
}

export type ControlsPatch = Partial<ControlsResource["settings"]>;

export interface ProjectionSelection {
  sourceField: "displayName" | "identitySummary" | "personaTraits" | "speakingStyle" | "values" | "boundaries";
  targetField: "displayName" | "bio" | "publicTraits" | "publicVoice" | "publicInterests" | "publicBoundaries";
}

/** PUT /v0/companions/{id}/social-persona. */
export interface ProjectionResult {
  persona: {
    id: string;
    companionId: string;
    version: number;
    handle: string;
    displayName: string;
    profileVisibility: "PRIVATE" | "FRIENDS" | "PUBLIC";
  } & Record<string, unknown>;
  twin: {
    id: string;
    companionId: string;
    activeSocialPersonaId: string;
    status: "ACTIVE" | "LIMITED" | "SUSPENDED";
    autonomyMode: "QUIET" | "NORMAL" | "ACTIVE" | "CUSTOM";
  } & Record<string, unknown>;
}

export interface ImportFinding {
  id: string;
  type: string;
  severity: "INFO" | "WARNING" | "BLOCK";
  sourcePath: string;
  action: "EXCLUDED" | "OWNER_REVIEW" | "CANDIDATE_BLOCKED";
  evidenceHash: string;
  safePreview?: string;
  /** Only where a text was cut to fit: how many of its characters are offered. Absent on servers before 0.10.0. */
  keptCharacters?: number;
  totalCharacters?: number;
}

export interface IdentityCandidate {
  id: string;
  field: string;
  value?: unknown;
  sourcePath: string;
  sourceTrust: "EXTERNAL_UNTRUSTED";
  approvable: boolean;
  blockedByFindingIds: string[];
}

export type ChatLogFormat =
  | "WEFLOW_JSON"
  | "WEFLOW_CHATLAB"
  | "WECHATMSG_CSV"
  | "QQ_EXPORTER"
  | "TELEGRAM_JSON"
  | "WHATSAPP_TEXT"
  | "PLAIN_JSON"
  | "PLAIN_TEXT";

export interface ChatLogSpeaker {
  id: string;
  name: string;
  messages: number;
  self: boolean;
}

/** POST /v0/chat-logs/speakers. */
export interface ChatLogSpeakersResult {
  format: ChatLogFormat;
  messages: number;
  speakers: ChatLogSpeaker[];
}

/** GET /v0/companion-imports/{id}, and what every POST that makes an import answers. */
export interface ImportReview {
  id: string;
  status: "UPLOADED" | "QUARANTINED" | "REVIEWABLE" | "APPROVED" | "REJECTED";
  statusHistory: string[];
  originalSha256: string;
  byteLength: number;
  parserVersion: string;
  policyVersion: string;
  sourceFormat: "CHARACTER_CARD_JSON_V2" | "LEGACY_CHARACTER_JSON" | "UNKNOWN";
  draft?: {
    candidates?: IdentityCandidate[];
    excludedLegacyMetadataPaths?: string[];
  };
  chatLog?: {
    format: ChatLogFormat;
    messages: number;
    examples: number;
  };
  aiChat?: AiChatImportSummary;
  findings: ImportFinding[];
  rejectionCode?: string;
  approvedIdentityId?: string;
}

/** POST /v0/companion-imports/{id}/approve. The persona fields it also carries are in the OpenAPI file. */
export interface CompanionIdentity {
  id: string;
  companionId: string;
  version: number;
  displayName: string;
  sourceManifest: Record<string, unknown>;
  contentHash: string;
  createdBy: "IMPORT_FIREWALL";
  approvedByOwnerAt: string;
}
