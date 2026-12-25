/** The Owner's identities and Companions, a Companion's public side, its life, notices and controls. */
import { contentHash } from "../base/canonical.ts";
import { admit, contentOf, settingOf, textOf } from "../content/guard.ts";
import { admitName } from "../content/names.ts";
import type { ControlsPatch, ProjectionSelection } from "../../../contracts/owner.ts";
import { invalid, isObject, requireUuid, requireString, requireDateTime, oneOf, requireObject, requireRevision, limitParam, cursorParam, readBefore } from "../base/fields.ts";
import { type Handler, idempotencyHash } from "../base/route.ts";

const SUBJECT_KINDS = ["OWNER", "COMPANION", "SOCIAL_TWIN"] as const;
const VISIBILITIES = ["PRIVATE", "FRIENDS", "PUBLIC"] as const;
const AUTONOMY_MODES = ["QUIET", "NORMAL", "ACTIVE", "CUSTOM"] as const;

const PROJECTION_TARGETS = new Map([
  ["displayName", "displayName"],
  ["identitySummary", "bio"],
  ["personaTraits", "publicTraits"],
  ["speakingStyle", "publicVoice"],
  ["values", "publicInterests"],
  ["boundaries", "publicBoundaries"],
]);

const viewerParam = (query: URLSearchParams, label: string) => {
  const kind = query.get("activeSubjectKind");
  const id = query.get("activeSubjectId");
  if (kind === null) return undefined;
  const activeSubjectKind = oneOf(kind, SUBJECT_KINDS, "activeSubjectKind");
  if (activeSubjectKind === "OWNER" && id !== null) {
    return invalid(`OWNER ${label} view does not accept activeSubjectId.`);
  }
  if (activeSubjectKind !== "OWNER" && id === null) {
    return invalid(`activeSubjectId is required for Companion or Social Twin ${label} views.`);
  }
  return { activeSubjectKind, ...(id === null ? {} : { activeSubjectId: requireUuid(id, "activeSubjectId") }) };
};

const companionIdParam = (query: URLSearchParams): string => {
  const raw = query.get("companionId");
  if (raw === null) return invalid("companionId is required.");
  return requireUuid(raw, "companionId");
};

export const getIdentityContext: Handler = async ({ query, session }) => {
  const kind = query.get("activeSubjectKind");
  const id = query.get("activeSubjectId");
  if ((kind === null) !== (id === null)) {
    return invalid("activeSubjectKind and activeSubjectId must be provided together.");
  }
  const subject = kind === null ? undefined : {
    activeSubjectKind: oneOf(kind, SUBJECT_KINDS, "activeSubjectKind"),
    activeSubjectId: requireUuid(id, "activeSubjectId"),
  };
  return [200, await session.owner.getIdentityContext(subject)];
};

export const listOwnerCompanions: Handler = async ({ session }) =>
  [200, { items: await session.owner.listOwnerCompanions() }];

export const listWorldItems: Handler = async ({ query, session }) => {
  const limit = limitParam(query, 20);
  const before = query.get("beforeCreatedAt");
  const beforeCreatedAt = before === null ? undefined : requireDateTime(before, "beforeCreatedAt");
  return [200, await session.owner.listWorldItems(limit, beforeCreatedAt)];
};

const projectionSelection = (entry: unknown): ProjectionSelection => {
  if (!isObject(entry)) return invalid("projection selection is invalid.");
  if (Object.keys(entry).some((key) => key !== "sourceField" && key !== "targetField")) {
    return invalid("projection selection contains unsupported fields.");
  }
  const sourceField = String(entry.sourceField ?? "");
  const targetField = String(entry.targetField ?? "");
  if (PROJECTION_TARGETS.get(sourceField) !== targetField) {
    return invalid("projection mapping is not allowlisted.");
  }
  return { sourceField, targetField } as ProjectionSelection;
};

/** The public introduction the Owner wrote: 1 to 200 characters, "" to take it away (null in the request), undefined to leave it. */
const publicBio = (value: unknown): string | undefined => {
  if (value === undefined) return undefined;
  if (value === null) return "";
  const bio = typeof value === "string" ? value.replaceAll("\r\n", "\n").trim() : "";
  const length = Array.from(bio).length;
  if (length < 1 || length > 200 || /[\x00-\x08\x0b-\x1f\x7f]/.test(bio)) return invalid("bio is invalid.");
  return bio;
};

/** Public fields the Owner takes back. The name cannot be, and the introduction has `bio` for it. */
const TAKEN_BACK = ["publicTraits", "publicVoice", "publicInterests", "publicBoundaries"] as const;

export const projectSocialPersona: Handler = async (context) => {
  const companionId = requireUuid(context.params[0], "companionId");
  const idempotencyKeyHash = idempotencyHash(context, "social-projection");
  const body = requireObject(context.request, [
    "sourceIdentityVersionId",
    "handle",
    "profileVisibility",
    "autonomyMode",
    "selections",
    "bio",
    "remove",
  ]);
  const sourceIdentityVersionId = requireUuid(body.sourceIdentityVersionId, "sourceIdentityVersionId");
  const handle = requireString(body.handle, "handle", 3, 30).trim().toLowerCase();
  if (!/^[a-z0-9_]{3,30}$/.test(handle)) return invalid("handle is invalid.");
  const profileVisibility = oneOf(body.profileVisibility, VISIBILITIES, "profileVisibility");
  const autonomyMode = oneOf(body.autonomyMode, AUTONOMY_MODES, "autonomyMode");
  if (!Array.isArray(body.selections) || body.selections.length < 1) {
    return invalid("selections must be a non-empty array.");
  }
  const selections = body.selections.map(projectionSelection);
  if (!selections.some((entry) => entry.sourceField === "displayName")) {
    return invalid("displayName projection is required.");
  }
  if (new Set(selections.map((entry) => entry.targetField)).size !== selections.length) {
    return invalid("projection target fields must be unique.");
  }
  const bio = publicBio(body.bio);
  if (!(body.remove === undefined || (Array.isArray(body.remove) && body.remove.length > 0 && body.remove.length <= TAKEN_BACK.length))) return invalid("remove is invalid.");
  const remove = (body.remove as unknown[] | undefined)?.map((field) => oneOf(field, TAKEN_BACK, "remove"));
  if (selections.some((entry) => (remove as string[] | undefined)?.includes(entry.targetField))) return invalid("a field is both selected and removed.");
  // What becomes public was written earlier, maybe before the content rules: looked at as it goes out.
  const persona = await context.session.chat?.persona(companionId) as { displayName?: unknown; document?: Record<string, unknown> } | undefined;
  if (profileVisibility === "PUBLIC") for (const name of [persona?.displayName, handle]) if (typeof name === "string") admitName(name);
  const chosen = selections.filter(({ targetField }) => bio === undefined || targetField !== "bio");
  const counted = await admit(contentOf(context.session), "PROFILE", textOf([...chosen.map(({ sourceField }) =>
    sourceField === "displayName" ? persona?.displayName : persona?.document?.[sourceField]), bio, handle]), settingOf(persona?.document));
  const projection = { companionId, sourceIdentityVersionId, handle, profileVisibility, autonomyMode, selections,
    ...(bio === undefined ? {} : { bio }), ...(remove === undefined ? {} : { remove }) };
  const projected = await context.session.owner.projectAndActivateSocialTwin({
    ...projection,
    idempotencyKeyHash,
    requestHash: contentHash(projection),
  });
  await counted(null);
  return [200, projected];
};

export const getCompanionProfile: Handler = async ({ query, params, session }) => {
  const viewer = viewerParam(query, "profile");
  return [200, await session.owner.getCompanionProfile(requireUuid(params[0], "companionId"), viewer)];
};

export const listLifeContinuity: Handler = async ({ query, session }) => {
  const limit = limitParam(query, 30);
  const viewer = viewerParam(query, "Life");
  const before = cursorParam(query, "beforeOccurredAt", "beforeId", "Life continuity ");
  return [200, await session.owner.listLifeContinuity(
    limit,
    viewer,
    before && { occurredAt: before.at, id: before.id },
  )];
};

export const listLifeEventInbox: Handler = async ({ query, session }) => {
  const limit = limitParam(query, 20);
  const before = cursorParam(query, "beforeCreatedAt", "beforeId", "Life Event ");
  return [200, await session.owner.listLifeEventInbox(limit, before && { createdAt: before.at, id: before.id })];
};

export const acknowledgeLifeEvent: Handler = async ({ params, session }) =>
  [200, await session.owner.acknowledgeLifeEvent(requireUuid(params[0], "itemId"))];

export const readLifeEventInbox: Handler = async ({ request, session }) =>
  [200, await session.owner.readLifeEventInbox(readBefore(request))];

export const getControls: Handler = async ({ query, session }) =>
  [200, await session.owner.getControls(companionIdParam(query))];

export const updateControls: Handler = async (context) => {
  const companionId = companionIdParam(context.query);
  const ifMatch = requireRevision(context.request);
  const idempotencyKeyHash = idempotencyHash(context, "controls");
  const body = requireObject(context.request, [
    "socialTwinVisibility",
    "socialAutonomyMode",
    "memorySharingScope",
    "notificationsEnabled",
  ]);
  if (Object.keys(body).length === 0) return invalid("At least one supported control is required.");
  if (body.socialTwinVisibility !== undefined) oneOf(body.socialTwinVisibility, VISIBILITIES, "socialTwinVisibility");
  if (body.socialAutonomyMode !== undefined) oneOf(body.socialAutonomyMode, AUTONOMY_MODES, "socialAutonomyMode");
  if (body.memorySharingScope !== undefined && body.memorySharingScope !== "PERMISSION_GATED_SOCIAL_ONLY") {
    return invalid("memorySharingScope is not supported.");
  }
  if (body.notificationsEnabled !== undefined && typeof body.notificationsEnabled !== "boolean") {
    return invalid("notificationsEnabled must be boolean.");
  }
  const patch = body as ControlsPatch;
  if (patch.socialTwinVisibility === "PUBLIC") {
    const shown = await context.session.owner.getCompanionProfile(companionId);
    if (shown !== undefined && shown.profileVisibility !== "PUBLIC") for (const name of [shown.displayName, shown.handle]) admitName(name);
  }
  return [200, await context.session.owner.updateControls({
    companionId,
    ifMatch,
    patch,
    idempotencyKeyHash,
    requestHash: contentHash({ companionId, ifMatch, patch }),
  })];
};
