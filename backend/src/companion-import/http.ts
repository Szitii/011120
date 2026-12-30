/** Bringing a Companion along (带家机过来): a card, a chat export, the chats of another AI app, or its letter; then the review. */
import { canonicalJson, contentHash, sha256 } from "../base/canonical.ts";
import { parseCharacterCard, parserMetadata } from "./parser.ts";
import { ImportPolicyError } from "./errors.ts";
import { ContentNotAllowed, contentOf, storedItem } from "../content/guard.ts";
import { admitImport, admitTicked } from "../content/import.ts";
import { MAX_CHAT_LOG_BYTES } from "../chat-log/parse.ts";
import { readExport } from "../chat-log/reader.ts";
import { CHAT_LOG_PARSER_VERSION } from "../chat-log/twin.ts";
import { AI_CHAT_PARSER_VERSION } from "./ai-chat.ts";
import { LETTER_PARSER_VERSION, LETTER_REQUEST, MAX_LETTER_CHARS, readLetter } from "./letter.ts";
import type { AiChatImportInput } from "../../../contracts/chat.ts";
import { CHAT_LOG_CONSENT } from "../../../contracts/legal.ts";
import { RequestProblem } from "../base/http.ts";
import type { AuthenticatedOwnerSession } from "../base/session.ts";
import { type ObjectValue, invalid, requireUuid, requireString, oneOf, requireObject } from "../base/fields.ts";
import { type RouteContext, type Handler, idempotencyHash } from "../base/route.ts";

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
export const countingRefusals = (parserVersion: string, handler: Handler): Handler => async (context) => {
  try {
    return await handler(context);
  } catch (error) {
    if (error instanceof ImportPolicyError || error instanceof ContentNotAllowed) {
      await context.session.owner.importRefused?.(parserVersion, error.code).catch(() => undefined);
    }
    throw error;
  }
};

export const createCompanionImport: Handler = async (context) => {
  const idempotencyKeyHash = idempotencyHash(context, "companion-import");
  return [201, await importCard(context, requireObject(context.request), parserMetadata.parserVersion, idempotencyKeyHash)];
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
export const readChatLogSpeakers: Handler = async ({ request, session }) => {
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
export const createChatLogImport: Handler = async (context) => {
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
  if (!Array.isArray(value) || value.length === 0) return invalid("messages must be a non-empty array.");
  for (const message of value as unknown[]) {
    const { role, text, at, ...rest } = (message ?? {}) as ObjectValue;
    if ((role !== "USER" && role !== "ASSISTANT") || typeof text !== "string" || !(at === undefined || (typeof at === "number" && at >= 0 && at <= LAST_TIME))
      || Object.keys(rest).length > 0) return invalid("messages is invalid.");
  }
  return value as AiChatImportInput["messages"];
};

/**
 * POST /v0/companion-imports/ai-chat: an AI companion of another app, from the Owner's own chats with
 * it. As for a chat log: read here, not kept, and what is made of it is reviewed like a card.
 */
export const createAiChatImport: Handler = async (context) => {
  const idempotencyKeyHash = idempotencyHash(context, "companion-import");
  const body = requireObject(context.request, ["source", "name", "messages"]);
  const made = await readExport("AI_CHAT", { input: { source: oneOf(body.source, ["CHATGPT", "CLAUDE", "OTHER"] as const, "source"),
    name: requireString(body.name, "name", 1, 200), messages: aiChatMessages(body.messages) } }, context.request.gone);
  const review = await importCard(context, made.card, AI_CHAT_PARSER_VERSION, idempotencyKeyHash);
  return [201, { ...review, aiChat: { messages: made.messages, examples: made.examples } }];
};

/** GET /v0/companion-imports/letter-request: what the Owner pastes to their companion where it lives now. */
export const getLetterRequest: Handler = async () => [200, { text: LETTER_REQUEST }];

/** POST /v0/companion-imports/letter: the companion's answer to it (搬家信), as a review. */
export const createLetterImport: Handler = async (context) => {
  const idempotencyKeyHash = idempotencyHash(context, "companion-import");
  const body = requireObject(context.request, ["text", "name"]);
  const letter = readLetter(requireString(body.text, "text", 1, MAX_LETTER_CHARS), body.name === undefined ? undefined : requireString(body.name, "name", 1, 200));
  return [201, await importCard(context, letter.card, LETTER_PARSER_VERSION, idempotencyKeyHash)];
};

export const getCompanionImportReview: Handler = async ({ params, session }) =>
  [200, await session.owner.getCompanionImportReview(requireUuid(params[0], "importId"))];

export const approveCompanionImport: Handler = async (context) => {
  const importId = requireUuid(context.params[0], "importId");
  const idempotencyKeyHash = idempotencyHash(context, "companion-import-approve");
  const body = requireObject(context.request, ["approvedCandidateIds", "companionId"]);
  const ids = body.approvedCandidateIds;
  if (!Array.isArray(ids) || ids.length < 1 || !ids.every((value) => typeof value === "string" && value.length > 0)) {
    return invalid("approvedCandidateIds must be a non-empty string array.");
  }
  const approvedCandidateIds = ids as string[];
  if (new Set(approvedCandidateIds).size !== approvedCandidateIds.length) {
    return invalid("approvedCandidateIds must be unique.");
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
