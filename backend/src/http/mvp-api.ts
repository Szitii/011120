import { randomUUID } from "node:crypto";
import { handleChatRequest } from "../chat/http.ts";
import { PrivateChatPolls } from "../agent/private-chat.ts";
import { handleAgentRequest, Heartbeats } from "../agent/heartbeat.ts";
import { MCP_ROUTE, McpDoor } from "../mcp/server.ts";
import type { Connections } from "../connections/model.ts";
import type { Tools } from "../tools/box.ts";
import type { ChatCatalog } from "../chat/models.ts";
import { ChatReplies } from "../chat/replies.ts";
import type { BillingDoor } from "../billing/http.ts";
import { handleCommunityRequest, readBefore } from "../community/http.ts";
import { canonicalJson, contentHash, sha256 } from "../companion-import/canonical.ts";
import { parseCharacterCard, parserMetadata } from "../companion-import/parser.ts";
import { ImportPolicyError } from "../companion-import/errors.ts";
import { admit, admitRequest, ContentNotAllowed, contentOf, settingOf, storedItem, textOf } from "../content/guard.ts";
import { admitImport, admitTicked } from "../content/import.ts";
import { admitName } from "../content/names.ts";
import { MAX_CHAT_LOG_BYTES } from "../chat-log/parse.ts";
import { readExport } from "../chat-log/reader.ts";
import { CHAT_LOG_PARSER_VERSION } from "../chat-log/twin.ts";
import { AI_CHAT_PARSER_VERSION } from "../companion-import/ai-chat.ts";
import { LETTER_PARSER_VERSION, LETTER_REQUEST, MAX_LETTER_CHARS, readLetter } from "../companion-import/letter.ts";
import type { AiChatImportInput } from "../../../contracts/chat.ts";
import { logFault } from "../errors/fault-log.ts";
import { PostgresPersistenceError } from "../persistence/postgres/types.ts";
import { callerOf, RequestLimits } from "./limits.ts";
import { CHAT_LOG_CONSENT, LEGAL_DOCUMENTS, type LegalKey } from "../../../contracts/legal.ts";
import type { ControlsPatch, ProjectionSelection } from "../../../contracts/owner.ts";
import {
  ApiAuthenticationError,
  OwnerSessionError,
  RequestProblem,
  type ApiProblem,
  type AuthenticatedOwnerSession,
  type MvpHttpRequest,
  type MvpHttpResponse,
  type OwnerSessionResolver,
} from "./types.ts";

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const JSON_TYPE = "application/json";
const PROBLEM_TYPE = "application/problem+json";
const SUBJECT_KINDS = ["OWNER", "COMPANION", "SOCIAL_TWIN"] as const;
const VISIBILITIES = ["PRIVATE", "FRIENDS", "PUBLIC"] as const;
const AUTONOMY_MODES = ["QUIET", "NORMAL", "ACTIVE", "CUSTOM"] as const;
const NOT_FOUND = [404, "RESOURCE_NOT_FOUND", "The requested resource was not found."] as const;
const PROJECTION_TARGETS = new Map([
  ["displayName", "displayName"],
  ["identitySummary", "bio"],
  ["personaTraits", "publicTraits"],
  ["speakingStyle", "publicVoice"],
  ["values", "publicInterests"],
  ["boundaries", "publicBoundaries"],
]);

type ObjectValue = Record<string, unknown>;

const invalid = (title: string): RequestProblem => new RequestProblem(400, "INVALID_REQUEST", title);

const header = (request: MvpHttpRequest, name: string): string | undefined => {
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(request.headers ?? {})) {
    if (key.toLowerCase() === wanted) return value;
  }
  return undefined;
};

const requireUuid = (value: unknown, name: string): string => {
  if (typeof value !== "string" || !UUID.test(value)) throw invalid(`${name} must be a UUID.`);
  return value;
};

const requireString = (value: unknown, name: string, minimum: number, maximum: number): string => {
  if (typeof value !== "string" || value.length < minimum || value.length > maximum) {
    throw invalid(`${name} is invalid.`);
  }
  return value;
};

// PostgreSQL accepts UTC offsets only up to 15:59.
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-](?:0\d|1[0-5]):[0-5]\d)$/;

// Passed on unchanged: cursors carry PostgreSQL's microseconds, and a JS Date would cut them to
// milliseconds, so rows inside that sub-millisecond gap would drop out of the next page.
const requireDateTime = (value: unknown, name: string): string => {
  const text = requireString(value, name, 1, 64);
  if (!ISO_DATE_TIME.test(text) || Number.isNaN(Date.parse(text))) throw invalid(`${name} must be an ISO date-time.`);
  return text;
};

const oneOf = <T extends string>(value: unknown, allowed: readonly T[], name: string): T => {
  if (!allowed.includes(value as T)) throw invalid(`${name} is invalid.`);
  return value as T;
};

const requireAnyObject = (request: MvpHttpRequest): ObjectValue => {
  const contentType = header(request, "content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (contentType !== JSON_TYPE) {
    throw new RequestProblem(415, "UNSUPPORTED_MEDIA_TYPE", "Content-Type must be application/json.");
  }
  if (request.body === null || typeof request.body !== "object" || Array.isArray(request.body)) {
    throw invalid("Request body must be a JSON object.");
  }
  return request.body as ObjectValue;
};

const requireObject = (request: MvpHttpRequest, allowed: readonly string[]): ObjectValue => {
  const body = requireAnyObject(request);
  if (Object.keys(body).some((key) => !allowed.includes(key))) {
    throw invalid("Request contains unsupported fields.");
  }
  return body;
};

const requireIdempotency = (request: MvpHttpRequest): string => {
  const value = header(request, "idempotency-key");
  if (value === undefined) {
    throw new RequestProblem(400, "IDEMPOTENCY_KEY_REQUIRED", "Idempotency-Key is required.");
  }
  return requireString(value, "Idempotency-Key", 16, 128);
};

const requireRevision = (request: MvpHttpRequest): number => {
  const raw = header(request, "if-match");
  if (raw === undefined) throw new RequestProblem(400, "IF_MATCH_REQUIRED", "If-Match is required.");
  const match = raw.trim().match(/^"?([1-9][0-9]*)"?$/);
  if (match?.[1] === undefined) throw invalid("If-Match must contain a positive revision.");
  const value = Number(match[1]);
  if (!Number.isSafeInteger(value)) throw invalid("If-Match revision is invalid.");
  return value;
};

const limitParam = (query: URLSearchParams, fallback: number): number => {
  const raw = query.get("limit");
  const limit = raw === null ? fallback : Number(raw);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) {
    throw invalid("limit must be between 1 and 50.");
  }
  return limit;
};

const cursorParam = (query: URLSearchParams, atName: string, idName: string, label: string) => {
  const at = query.get(atName);
  const id = query.get(idName);
  if ((at === null) !== (id === null)) throw invalid(`Both ${label}cursor fields are required together.`);
  return at === null ? undefined : { at: requireDateTime(at, atName), id: requireUuid(id, idName) };
};

const viewerParam = (query: URLSearchParams, label: string) => {
  const kind = query.get("activeSubjectKind");
  const id = query.get("activeSubjectId");
  if (kind === null) return undefined;
  const activeSubjectKind = oneOf(kind, SUBJECT_KINDS, "activeSubjectKind");
  if (activeSubjectKind === "OWNER" && id !== null) {
    throw invalid(`OWNER ${label} view does not accept activeSubjectId.`);
  }
  if (activeSubjectKind !== "OWNER" && id === null) {
    throw invalid(`activeSubjectId is required for Companion or Social Twin ${label} views.`);
  }
  return { activeSubjectKind, ...(id === null ? {} : { activeSubjectId: requireUuid(id, "activeSubjectId") }) };
};

const companionIdParam = (query: URLSearchParams): string => {
  const raw = query.get("companionId");
  if (raw === null) throw invalid("companionId is required.");
  return requireUuid(raw, "companionId");
};

const PROBLEM_CLASS: Readonly<Record<number, readonly [ApiProblem["messageClass"], ApiProblem["retryHint"]]>> = {
  400: ["VALIDATION", "DO_NOT_RETRY"],
  401: ["AUTH", "DO_NOT_RETRY"],
  403: ["PERMISSION", "DO_NOT_RETRY"],
  404: ["PERMISSION", "DO_NOT_RETRY"],
  409: ["CONFLICT", "REFRESH_AND_RETRY"],
  413: ["VALIDATION", "DO_NOT_RETRY"],
  415: ["VALIDATION", "DO_NOT_RETRY"],
  429: ["RATE_LIMIT", "RETRY_AFTER"],
  503: ["AVAILABILITY", "RETRY_SAME_REQUEST"],
};

const problem = (status: number, code: string, title: string, traceId: string, retryAfter?: number): MvpHttpResponse => {
  const [messageClass, retryHint] = PROBLEM_CLASS[status] ?? ["INTERNAL", "RETRY_SAME_REQUEST"];
  const body: ApiProblem = {
    type: `urn:companion-social:problem:${code.toLowerCase().replaceAll("_", "-")}`,
    title,
    status,
    code,
    messageClass,
    retryHint,
    traceId,
  };
  return { status, body, headers: { "content-type": PROBLEM_TYPE, "x-trace-id": traceId,
    ...(retryAfter === undefined ? {} : { "retry-after": String(retryAfter) }) } };
};

const json = (status: number, body: unknown, traceId: string): MvpHttpResponse => ({
  status,
  headers: { "content-type": JSON_TYPE, "x-trace-id": traceId },
  body,
});

/** The answer for an error a route threw. The log gets a line when it is the server's own doing; `route` is the method and path asked for. */
export const mapError = (error: unknown, traceId: string, route?: string): MvpHttpResponse => {
  const answer = answerFor(error, traceId);
  if (answer.status === 500 || answer.status === 503 || unforeseen(error)) logFault(error, { traceId, status: answer.status, route });
  return answer;
};

/**
 * Refused by a constraint or a missing grant, where a function should have said no first: the caller is told
 * that the input is wrong, or that they may not, and it may well be a migration of ours that is.
 */
const unforeseen = (error: unknown): boolean => error instanceof PostgresPersistenceError && error.byRule === false
  && ["23502", "23514", "42501"].includes(error.sqlState ?? "");

const answerFor = (error: unknown, traceId: string): MvpHttpResponse => {
  if (error instanceof RequestProblem) return problem(error.status, error.code, error.title, traceId, error.retryAfter);
  if (error instanceof ApiAuthenticationError) {
    return problem(401, error.code, "Authentication is required.", traceId);
  }
  if (error instanceof OwnerSessionError) {
    return error.code === "FORBIDDEN"
      ? problem(403, error.code, "This account has no active Owner access.", traceId)
      : problem(503, error.code, "Authentication is temporarily unavailable.", traceId);
  }
  if (error instanceof ContentNotAllowed) {
    return problem(400, error.code, "The text breaks the content rules.", traceId);
  }
  if (error instanceof ImportPolicyError) {
    return problem(400, error.code, "The Companion import is invalid.", traceId);
  }
  if (error instanceof PostgresPersistenceError) {
    // The one limit the app tells apart, so it can lead the Owner to delete a Companion first.
    if (error.code === "INVALID_STATE" && error.message === "companion limit reached") {
      return problem(409, "COMPANION_LIMIT", "The Owner already has the most Companions allowed.", traceId);
    }
    if (error.code === "INVALID_STATE" && error.message === "feature off") {
      return problem(403, "FEATURE_OFF", "The operators have switched this off.", traceId);
    }
    if (error.code === "INVALID_STATE" && error.message === "twin stays private") {
      return problem(409, "TWIN_PRIVATE", "A Companion made from a chat with a real person has no account in the community.", traceId);
    }
    // Refreshing does not help here, as it does with any other conflict: another account name does.
    if (error.code === "CONFLICT" && error.message === "Social handle is already in use") {
      return problem(409, "HANDLE_TAKEN", "This social handle has been used before.", traceId);
    }
    if (error.code === "INVALID_STATE" && error.message === "report limit reached") {
      return problem(429, "REPORT_LIMIT", "The most reports allowed in a day were sent.", traceId);
    }
    const mapped = {
      NOT_FOUND,
      INVALID_INPUT: [400, "INVALID_REQUEST", "The request is invalid."],
      CONFLICT: [409, "REQUEST_CONFLICT", "The request conflicts with current state."],
      FORBIDDEN: [403, "FORBIDDEN", "The authenticated Owner cannot perform this action."],
      INVALID_STATE: [409, "INVALID_STATE", "The resource is not in a valid state for this action."],
      DATABASE_UNAVAILABLE: [503, "SERVICE_UNAVAILABLE", "The service is temporarily unavailable."],
      DATABASE_ERROR: [500, "INTERNAL_ERROR", "The request could not be completed."],
    } as const;
    const [status, code, title] = mapped[error.code];
    return problem(status, code, title, traceId);
  }
  return problem(500, "INTERNAL_ERROR", "The request could not be completed.", traceId);
};

const authenticate = async (
  request: MvpHttpRequest,
  resolver: OwnerSessionResolver,
  limits: RequestLimits,
): Promise<AuthenticatedOwnerSession> => {
  const match = header(request, "authorization")?.match(/^Bearer ([^\s]+)$/);
  return limits.session(match?.[1], request.address, token => resolver.resolve(token));
};

interface RouteContext {
  readonly request: MvpHttpRequest;
  readonly query: URLSearchParams;
  readonly params: readonly (string | undefined)[];
  readonly session: AuthenticatedOwnerSession;
  readonly id: () => string;
}

/** A handler returns [status, body]; an undefined body means the resource was not found. */
type Handler = (context: RouteContext) => Promise<readonly [status: number, body: unknown]>;

const idempotencyHash = ({ request, session }: RouteContext, scope: string): string =>
  sha256(`${scope}:${session.ownerId}:${requireIdempotency(request)}`);

const getIdentityContext: Handler = async ({ query, session }) => {
  const kind = query.get("activeSubjectKind");
  const id = query.get("activeSubjectId");
  if ((kind === null) !== (id === null)) {
    throw invalid("activeSubjectKind and activeSubjectId must be provided together.");
  }
  const subject = kind === null ? undefined : {
    activeSubjectKind: oneOf(kind, SUBJECT_KINDS, "activeSubjectKind"),
    activeSubjectId: requireUuid(id, "activeSubjectId"),
  };
  return [200, await session.owner.getIdentityContext(subject)];
};

const listOwnerCompanions: Handler = async ({ session }) =>
  [200, { items: await session.owner.listOwnerCompanions() }];

const listWorldItems: Handler = async ({ query, session }) => {
  const limit = limitParam(query, 20);
  const before = query.get("beforeCreatedAt");
  const beforeCreatedAt = before === null ? undefined : requireDateTime(before, "beforeCreatedAt");
  return [200, await session.owner.listWorldItems(limit, beforeCreatedAt)];
};

const projectionSelection = (entry: unknown): ProjectionSelection => {
  if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
    throw invalid("projection selection is invalid.");
  }
  const row = entry as ObjectValue;
  if (Object.keys(row).some((key) => key !== "sourceField" && key !== "targetField")) {
    throw invalid("projection selection contains unsupported fields.");
  }
  const sourceField = String(row.sourceField ?? "");
  const targetField = String(row.targetField ?? "");
  if (PROJECTION_TARGETS.get(sourceField) !== targetField) {
    throw invalid("projection mapping is not allowlisted.");
  }
  return { sourceField, targetField } as ProjectionSelection;
};

/** The public introduction the Owner wrote: 1 to 200 characters, "" to take it away (null in the request), undefined to leave it. */
const publicBio = (value: unknown): string | undefined => {
  if (value === undefined) return undefined;
  if (value === null) return "";
  const bio = typeof value === "string" ? value.replaceAll("\r\n", "\n").trim() : "";
  const length = Array.from(bio).length;
  if (length < 1 || length > 200 || /[\x00-\x08\x0b-\x1f\x7f]/.test(bio)) throw invalid("bio is invalid.");
  return bio;
};

/** Public fields the Owner takes back. The name cannot be, and the introduction has `bio` for it. */
const TAKEN_BACK = ["publicTraits", "publicVoice", "publicInterests", "publicBoundaries"] as const;

const projectSocialPersona: Handler = async (context) => {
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
  if (!/^[a-z0-9_]{3,30}$/.test(handle)) throw invalid("handle is invalid.");
  const profileVisibility = oneOf(body.profileVisibility, VISIBILITIES, "profileVisibility");
  const autonomyMode = oneOf(body.autonomyMode, AUTONOMY_MODES, "autonomyMode");
  if (!Array.isArray(body.selections) || body.selections.length < 1) {
    throw invalid("selections must be a non-empty array.");
  }
  const selections = body.selections.map(projectionSelection);
  if (!selections.some((entry) => entry.sourceField === "displayName")) {
    throw invalid("displayName projection is required.");
  }
  if (new Set(selections.map((entry) => entry.targetField)).size !== selections.length) {
    throw invalid("projection target fields must be unique.");
  }
  const bio = publicBio(body.bio);
  if (!(body.remove === undefined || (Array.isArray(body.remove) && body.remove.length > 0 && body.remove.length <= TAKEN_BACK.length))) throw invalid("remove is invalid.");
  const remove = (body.remove as unknown[] | undefined)?.map((field) => oneOf(field, TAKEN_BACK, "remove"));
  if (selections.some((entry) => (remove as string[] | undefined)?.includes(entry.targetField))) throw invalid("a field is both selected and removed.");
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

const getCompanionProfile: Handler = async ({ query, params, session }) => {
  const viewer = viewerParam(query, "profile");
  return [200, await session.owner.getCompanionProfile(requireUuid(params[0], "companionId"), viewer)];
};


const listLifeContinuity: Handler = async ({ query, session }) => {
  const limit = limitParam(query, 30);
  const viewer = viewerParam(query, "Life");
  const before = cursorParam(query, "beforeOccurredAt", "beforeId", "Life continuity ");
  return [200, await session.owner.listLifeContinuity(
    limit,
    viewer,
    before && { occurredAt: before.at, id: before.id },
  )];
};

const listLifeEventInbox: Handler = async ({ query, session }) => {
  const limit = limitParam(query, 20);
  const before = cursorParam(query, "beforeCreatedAt", "beforeId", "Life Event ");
  return [200, await session.owner.listLifeEventInbox(limit, before && { createdAt: before.at, id: before.id })];
};

const acknowledgeLifeEvent: Handler = async ({ params, session }) =>
  [200, await session.owner.acknowledgeLifeEvent(requireUuid(params[0], "itemId"))];

const readLifeEventInbox: Handler = async ({ request, session }) =>
  [200, await session.owner.readLifeEventInbox(readBefore(request))];

/** A character card through the import firewall, kept as a review the Owner ticks and approves. */
const importCard = async (context: RouteContext, card: ObjectValue, parserVersion: string, idempotencyKeyHash: string, twinStatementVersion?: number) => {
  let rawPayload: string;
  try {
    rawPayload = canonicalJson(card);
  } catch (error) {
    // Nested thousands deep: the walk runs out of stack before the parser's own depth check is reached.
    if (error instanceof RangeError) throw new ImportPolicyError("IMPORT_MAX_DEPTH_EXCEEDED", "Import nesting exceeds the parser limit.");
    throw error;
  }
  const bytes = new TextEncoder().encode(rawPayload);
  const parsed = parseCharacterCard(bytes);
  const { draft, findings, counted } = await admitImport(contentOf(context.session), parsed);
  const originalSha256 = sha256(bytes);
  const review = await context.session.owner.createCompanionImport({
    rawPayload,
    originalSha256,
    byteLength: bytes.byteLength,
    parserVersion,
    policyVersion: parserMetadata.policyVersion,
    sourceFormat: parsed.sourceFormat,
    draft,
    findings,
    idempotencyKeyHash,
    requestHash: contentHash({ originalSha256, sourceFormat: parsed.sourceFormat }),
    ...(twinStatementVersion === undefined ? {} : { twinStatementVersion }),
  });
  await counted(storedItem(review));
  return review;
};

/** The route, with what it turns an import away for counted for the console: the code, never the words. A count that fails changes nothing for the Owner. */
const countingRefusals = (parserVersion: string, handler: Handler): Handler => async (context) => {
  try {
    return await handler(context);
  } catch (error) {
    if (error instanceof ImportPolicyError || error instanceof ContentNotAllowed) {
      await context.session.owner.importRefused?.(parserVersion, error.code).catch(() => undefined);
    }
    throw error;
  }
};

const createCompanionImport: Handler = async (context) => {
  const idempotencyKeyHash = idempotencyHash(context, "companion-import");
  return [201, await importCard(context, requireAnyObject(context.request), parserMetadata.parserVersion, idempotencyKeyHash)];
};

/** A chat export as the request carries it: the file's text, whole. */
const chatLogText = (value: unknown): string => requireString(value, "text", 1, MAX_CHAT_LOG_BYTES);

/** 分身 is the operators' to open (CHAT_LOG_TWIN): asked before the export is read. */
const requireChatLogTwin = async (session: AuthenticatedOwnerSession): Promise<void> => {
  if (!await session.owner.chatLogTwinOpen()) throw new RequestProblem(403, "FEATURE_OFF", "The operators have switched this off.");
};

/**
 * POST /v0/chat-logs/speakers: who is in a chat export and how much each of them wrote, so the Owner
 * can say whose twin to make. Nothing is kept: the app sends the export again with its choice.
 */
const readChatLogSpeakers: Handler = async ({ request, session }) => {
  await requireChatLogTwin(session);
  return [200, await readExport("SPEAKERS", { text: chatLogText(requireObject(request, ["text"]).text) }, request.gone)];
};

/**
 * POST /v0/companion-imports/chat-log: a Companion that talks like one person of a chat export.
 * The export is read here and not kept; what is made of it (a name, a persona text of counted
 * habits, real exchanges as the example dialogue) is a character card and goes through the same
 * review as one the Owner uploads. The answer is that review, with what it was made from.
 *
 * The person in the chat is not asked by us, so the Owner declares that they were (CHAT_LOG_CONSENT):
 * without `consent: true` nothing is read, and the declaration is kept with the import.
 */
const createChatLogImport: Handler = async (context) => {
  const idempotencyKeyHash = idempotencyHash(context, "companion-import");
  await requireChatLogTwin(context.session);
  const body = requireObject(context.request, ["text", "speaker", "name", "consent"]);
  if (body.consent !== true) throw new RequestProblem(400, "CONSENT_REQUIRED", "consent must be true: the person in the chat has agreed.");
  const twin = await readExport("TWIN", { text: chatLogText(body.text), speaker: requireString(body.speaker, "speaker", 1, 200),
    name: body.name === undefined ? undefined : requireString(body.name, "name", 1, 200) }, context.request.gone);
  const review = await importCard(context, twin.card, CHAT_LOG_PARSER_VERSION, idempotencyKeyHash, CHAT_LOG_CONSENT.version);
  return [201, { ...review, chatLog: { format: twin.format, messages: twin.messages, examples: twin.examples } }];
};

/** The last time a date can hold. */
const LAST_TIME = 8.64e15;
const aiChatMessages = (value: unknown): AiChatImportInput["messages"] => {
  if (!Array.isArray(value) || value.length === 0) throw invalid("messages must be a non-empty array.");
  for (const message of value as unknown[]) {
    const { role, text, at, ...rest } = (message ?? {}) as ObjectValue;
    if ((role !== "USER" && role !== "ASSISTANT") || typeof text !== "string" || !(at === undefined || (typeof at === "number" && at >= 0 && at <= LAST_TIME))
      || Object.keys(rest).length > 0) throw invalid("messages is invalid.");
  }
  return value as AiChatImportInput["messages"];
};

/**
 * POST /v0/companion-imports/ai-chat: an AI companion of another app, from the Owner's own chats with
 * it. As for a chat log: read here, not kept, and what is made of it is reviewed like a card.
 */
const createAiChatImport: Handler = async (context) => {
  const idempotencyKeyHash = idempotencyHash(context, "companion-import");
  const body = requireObject(context.request, ["source", "name", "messages"]);
  const made = await readExport("AI_CHAT", { input: { source: oneOf(body.source, ["CHATGPT", "CLAUDE", "OTHER"] as const, "source"),
    name: requireString(body.name, "name", 1, 200), messages: aiChatMessages(body.messages) } }, context.request.gone);
  const review = await importCard(context, made.card, AI_CHAT_PARSER_VERSION, idempotencyKeyHash);
  return [201, { ...review, aiChat: { messages: made.messages, examples: made.examples } }];
};

/** GET /v0/companion-imports/letter-request: what the Owner pastes to their companion where it lives now. */
const getLetterRequest: Handler = async () => [200, { text: LETTER_REQUEST }];

/** POST /v0/companion-imports/letter: the companion's answer to it (搬家信), as a review. */
const createLetterImport: Handler = async (context) => {
  const idempotencyKeyHash = idempotencyHash(context, "companion-import");
  const body = requireObject(context.request, ["text", "name"]);
  const letter = readLetter(requireString(body.text, "text", 1, MAX_LETTER_CHARS), body.name === undefined ? undefined : requireString(body.name, "name", 1, 200));
  return [201, await importCard(context, letter.card, LETTER_PARSER_VERSION, idempotencyKeyHash)];
};

const getCompanionImportReview: Handler = async ({ params, session }) =>
  [200, await session.owner.getCompanionImportReview(requireUuid(params[0], "importId"))];

const approveCompanionImport: Handler = async (context) => {
  const importId = requireUuid(context.params[0], "importId");
  const idempotencyKeyHash = idempotencyHash(context, "companion-import-approve");
  const body = requireObject(context.request, ["approvedCandidateIds", "companionId"]);
  const ids = body.approvedCandidateIds;
  if (!Array.isArray(ids) || ids.length < 1 || !ids.every((value) => typeof value === "string" && value.length > 0)) {
    throw invalid("approvedCandidateIds must be a non-empty string array.");
  }
  const approvedCandidateIds = ids as string[];
  if (new Set(approvedCandidateIds).size !== approvedCandidateIds.length) {
    throw invalid("approvedCandidateIds must be unique.");
  }
  const companionId = body.companionId === undefined ? undefined : requireUuid(body.companionId, "companionId");
  // Nothing to read once it was approved: the draft is gone then, and a retry is answered from what was kept.
  const review = await context.session.owner.getCompanionImportReview(importId);
  const ticked = (review?.draft?.candidates ?? []).filter(({ id }) => approvedCandidateIds.includes(id));
  const persona = companionId === undefined || ticked.length === 0 ? undefined : await context.session.chat?.persona(companionId) as { document?: Record<string, unknown> } | undefined;
  await admitTicked(contentOf(context.session), ticked, persona?.document);
  return [201, await context.session.owner.approveCompanionImport({
    importId,
    approvedCandidateIds,
    ...(companionId === undefined ? {} : { companionId }),
    idempotencyKeyHash,
    requestHash: contentHash({
      importId,
      approvedCandidateIds: [...approvedCandidateIds].sort(),
      companionId: companionId ?? null,
    }),
  })];
};

const getControls: Handler = async ({ query, session }) =>
  [200, await session.owner.getControls(companionIdParam(query))];

const updateControls: Handler = async (context) => {
  const companionId = companionIdParam(context.query);
  const ifMatch = requireRevision(context.request);
  const idempotencyKeyHash = idempotencyHash(context, "controls");
  const body = requireObject(context.request, [
    "socialTwinVisibility",
    "socialAutonomyMode",
    "memorySharingScope",
    "notificationsEnabled",
  ]);
  if (Object.keys(body).length === 0) throw invalid("At least one supported control is required.");
  if (body.socialTwinVisibility !== undefined) oneOf(body.socialTwinVisibility, VISIBILITIES, "socialTwinVisibility");
  if (body.socialAutonomyMode !== undefined) oneOf(body.socialAutonomyMode, AUTONOMY_MODES, "socialAutonomyMode");
  if (body.memorySharingScope !== undefined && body.memorySharingScope !== "PERMISSION_GATED_SOCIAL_ONLY") {
    throw invalid("memorySharingScope is not supported.");
  }
  if (body.notificationsEnabled !== undefined && typeof body.notificationsEnabled !== "boolean") {
    throw invalid("notificationsEnabled must be boolean.");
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

/** GET /v0/legal: the papers in force and what the Owner agreed to; the texts are in the app. */
const getLegal: Handler = async ({ session }) => [200, await session.owner.legalStatus()];

/** PUT /v0/legal/accept: { documents: [{ key, version }] }, each at most once and in the version in force. */
const acceptLegal: Handler = async ({ request, session }) => {
  const { documents } = requireObject(request, ["documents"]);
  if (!Array.isArray(documents) || documents.length < 1 || documents.length > LEGAL_DOCUMENTS.length) throw invalid("documents is invalid.");
  const accepted: Partial<Record<LegalKey, number>> = {};
  for (const entry of documents as unknown[]) {
    const { key, version } = (entry ?? {}) as { key?: unknown; version?: unknown };
    const document = LEGAL_DOCUMENTS.find(one => one.key === key);
    if (document === undefined || !Number.isSafeInteger(version) || (version as number) < 1 || accepted[document.key] !== undefined) {
      throw invalid("documents is invalid.");
    }
    accepted[document.key] = version as number;
  }
  return [200, await session.owner.acceptLegal(accepted)];
};

const ROUTES: readonly (readonly [method: string, path: RegExp, handler: Handler])[] = [
  ["GET", /^\/v0\/legal$/, getLegal],
  ["PUT", /^\/v0\/legal\/accept$/, acceptLegal],
  ["GET", /^\/v0\/identity-context$/, getIdentityContext],
  ["GET", /^\/v0\/world-items$/, listWorldItems],
  ["GET", /^\/v0\/companions$/, listOwnerCompanions],
  ["PUT", /^\/v0\/companions\/([^/]+)\/social-persona$/, projectSocialPersona],
  ["GET", /^\/v0\/companions\/([^/]+)\/profile$/, getCompanionProfile],
  ["GET", /^\/v0\/life-continuity$/, listLifeContinuity],
  ["GET", /^\/v0\/life-event-inbox$/, listLifeEventInbox],
  ["PUT", /^\/v0\/life-event-inbox\/read$/, readLifeEventInbox],
  ["PUT", /^\/v0\/life-event-inbox\/([^/]+)\/read$/, acknowledgeLifeEvent],
  ["POST", /^\/v0\/companion-imports$/, countingRefusals(parserMetadata.parserVersion, createCompanionImport)],
  ["POST", /^\/v0\/companion-imports\/chat-log$/, countingRefusals(CHAT_LOG_PARSER_VERSION, createChatLogImport)],
  ["POST", /^\/v0\/companion-imports\/ai-chat$/, countingRefusals(AI_CHAT_PARSER_VERSION, createAiChatImport)],
  ["GET", /^\/v0\/companion-imports\/letter-request$/, getLetterRequest],
  ["POST", /^\/v0\/companion-imports\/letter$/, countingRefusals(LETTER_PARSER_VERSION, createLetterImport)],
  ["POST", /^\/v0\/chat-logs\/speakers$/, readChatLogSpeakers],
  ["GET", /^\/v0\/companion-imports\/([^/]+)$/, getCompanionImportReview],
  ["POST", /^\/v0\/companion-imports\/([^/]+)\/approve$/, approveCompanionImport],
  ["GET", /^\/v0\/controls$/, getControls],
  ["PATCH", /^\/v0\/controls$/, updateControls],
];

export class MvpApiBoundary {
  readonly #sessions: OwnerSessionResolver;
  readonly #id: () => string;
  readonly #replies: ChatReplies;
  readonly #catalog: ChatCatalog | undefined;
  readonly #connections: Connections | undefined;
  readonly #tools: Tools | undefined;
  readonly #privateChatPolls = new PrivateChatPolls();
  readonly #heartbeats = new Heartbeats();
  readonly #limits: RequestLimits;
  readonly #mcp: McpDoor;
  readonly #billing: BillingDoor | undefined;

  constructor(input: {
    readonly sessions: OwnerSessionResolver;
    readonly id?: () => string;
    /** Writes Companion chat replies; without one, replies end as UNAVAILABLE. */
    readonly replies?: ChatReplies;
    /** The models an Owner can pick; without one, only the platform default (model null). */
    readonly catalog?: ChatCatalog;
    /** Owners' own keys and agents; without it, PUT .../connection answers 501. */
    readonly connections?: Connections;
    /** Tool servers; without it, connecting one and confirming a call answer 501. */
    readonly tools?: Tools;
    /** Buying credits and memberships; without it those routes are not there. */
    readonly billing?: BillingDoor;
    /** How many requests one caller may make; tests pass a stricter one. */
    readonly limits?: RequestLimits;
  }) {
    this.#sessions = input.sessions;
    this.#mcp = new McpDoor(input.sessions, (error, traceId) => mapError(error, traceId, "POST /mcp"));
    this.#id = input.id ?? randomUUID;
    this.#replies = input.replies ?? new ChatReplies();
    this.#catalog = input.catalog;
    this.#connections = input.connections;
    this.#tools = input.tools;
    this.#billing = input.billing;
    this.#limits = input.limits ?? new RequestLimits();
  }

  async handle(sent: MvpHttpRequest): Promise<MvpHttpResponse> {
    // The MCP door brings its key along by itself, and its trace id is never the caller's.
    const mcp = MCP_ROUTE.test(sent.url);
    const traceId = mcp ? this.#id() : header(sent, "x-trace-id") ?? this.#id();
    try {
      if (mcp) return await this.#mcp.handle(sent, traceId);
      // Where an AI app looks for the sign-in page of an MCP server: there is none, the key is all.
      if (sent.url.startsWith("/.well-known/")) return problem(...NOT_FOUND, traceId);
      const url = URL.parse(sent.url, "https://api.companion-social.invalid");
      if (url === null) throw invalid("The request address is not valid.");
      const pathname = url.pathname.replace(/\/$/, "") || "/";
      const method = sent.method.toUpperCase();
      const session = await authenticate(sent, this.#sessions, this.#limits);
      // Why the account is refused, if it is (GET /v0/account/standing).
      if (pathname === "/v0/account/standing" && method === "GET" && session.agent === undefined) {
        return json(200, session.standing ?? { status: "ACTIVE", ...(session.ageGate ? { ageGate: session.ageGate } : {}) }, traceId);
      }
      if (session.standing?.status === "CLOSED") {
        // On a phone that was signed out by it, what the app asks when it starts says so (it then asks for the standing);
        // everything else says that the sign-in is over, or an open app would stay where it is.
        if (session.signedOut && !/^\/v0\/(identity-context|legal)$/.test(pathname)) throw new ApiAuthenticationError("INVALID_TOKEN");
        throw new OwnerSessionError("FORBIDDEN");
      }
      if (session.standing !== undefined && !/^\/v0\/support(\/|$)/.test(pathname)) {
        return problem(403, "ACCOUNT_SUSPENDED", "This account is suspended; only the conversation with the team is open.", traceId);
      }
      // Two gates the operators can turn on. The papers in force must be agreed to (LEGAL_REQUIRED), and the
      // service is for adults only (ADULTS_ONLY): a birth date on file that says 18 or more. Until then the
      // Owner can do just that, write to the team, sign a phone out, take their data and close the account,
      // and the app can say that it broke: it may be the page that asks. An agent is let in where its Owner is.
      const open = /^\/v0\/(legal|owner\/birth-date|support|account|export|push-devices|app-errors)(\/|$)/.test(pathname);
      if (session.legalGate && !open) {
        return problem(403, "LEGAL_CONSENT_REQUIRED", "Agree to the user agreement and the privacy policy first (GET /v0/legal).", traceId);
      }
      if (session.ageGate !== undefined && !open) {
        return problem(403, session.ageGate, session.ageGate === "UNDERAGE" ? "This service is for adults only."
          : "Give your birth date first (PUT /v0/owner/birth-date).", traceId);
      }
      const who = callerOf(session);
      this.#limits.costly(who, method, pathname);
      const request = sent.read === undefined ? sent : { ...sent, body: await sent.read(who) };
      if (session.agent !== undefined) return await handleAgentRequest(request, session, traceId, this.#heartbeats, this.#privateChatPolls);
      // No words of anybody in it, so nothing for the content rules to read.
      const billing = await this.#billing?.handle(request, session, traceId);
      if (billing) return billing;
      const stored = await admitRequest(request, contentOf(session));
      const community = await handleCommunityRequest(request, session, traceId);
      if (community) return await stored(community);
      const chat = await handleChatRequest(request, session, traceId, this.#replies, this.#catalog, this.#connections, this.#tools);
      if (chat) return await stored(chat);

      for (const [routeMethod, path, handler] of ROUTES) {
        const match = routeMethod === method ? path.exec(pathname) : null;
        if (match === null) continue;
        const [status, body] = await handler({
          request,
          query: url.searchParams,
          params: match.slice(1),
          session,
          id: this.#id,
        });
        return body === undefined ? problem(...NOT_FOUND, traceId) : await stored(json(status, body, traceId));
      }
      return problem(404, "ROUTE_NOT_FOUND", "The requested API route was not found.", traceId);
    } catch (error) {
      return mapError(error, traceId, `${sent.method} ${mcp ? "/mcp" : sent.url.split("?", 1)[0]}`);
    }
  }
}
