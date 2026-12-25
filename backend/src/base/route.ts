import { sha256 } from "./canonical.ts";
import { hasActiveContent, hasCredential, hasPii, hasPromptInjection } from "./private-text.ts";
import { PostgresPersistenceError } from "../persistence/postgres/types.ts";
import type { AuthenticatedOwnerSession } from "../http/types.ts";
import type { MvpHttpRequest, MvpHttpResponse } from "./http.ts";
import type { ChatShareInput, PersonaRefusal } from "../../../contracts/chat.ts";
import type { ChatCatalog } from "../chat/models.ts";
import type { Connections } from "../connections/model.ts";
import type { Tools } from "../tools/box.ts";
import type { ChatPort } from "../chat/port.ts";
import type { ChatReplies } from "../chat/replies.ts";

export const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const invalid = (): never => { throw new PostgresPersistenceError("INVALID_INPUT", "Invalid chat request."); };
export const notFound = (): never => { throw new PostgresPersistenceError("NOT_FOUND", "Chat route not found."); };
// In lower case, as the database writes ids: a secret sealed for a Companion is bound to its id letter for letter.
export const id = (value: unknown): string => typeof value === "string" && UUID.test(value) ? value.toLowerCase() : invalid();
export const header = (request: MvpHttpRequest, name: string): string | undefined =>
  Object.entries(request.headers ?? {}).find(([key]) => key.toLowerCase() === name)?.[1];
export const ids = (value: unknown, min: number): string[] =>
  Array.isArray(value) && value.length >= min && value.length <= 8 ? value.map(id) : invalid();

/** Pictures deleted in one request to Storage. */
const DROPPED_AT_ONCE = 100;
/**
 * The pictures of what was just deleted (a recalled message, a chat, a Companion's chats and avatar): the database
 * names them in `droppedImages` and they are deleted from Storage here, with the Owner's own sign-in.
 * The rest of the answer is the app's. What Storage does not delete at the second try either waits for the
 * cleaner (media_trash_add), and the log says how many.
 */
export async function dropped(session: AuthenticatedOwnerSession, port: ChatPort, answer: unknown): Promise<unknown> {
  const { droppedImages, ...rest } = (answer ?? {}) as { droppedImages?: unknown };
  const paths = Array.isArray(droppedImages) ? droppedImages.filter((path): path is string => typeof path === "string") : [];
  const drop = session.dropPictures;
  if (drop === undefined) return rest;
  let gone = 0;
  while (gone < paths.length) {
    const part = paths.slice(gone, gone + DROPPED_AT_ONCE);
    // Down for one part, down for the rest: the app is waiting for its answer.
    if (!await drop(part).catch(() => drop(part)).then(() => true, () => false)) break;
    gone += part.length;
  }
  const left = paths.slice(gone);
  if (left.length > 0) {
    const waiting = await port.trashPictures(left).catch(() => 0);
    console.error(JSON.stringify({ event: "pictures_left", count: left.length, waiting }));
  }
  return rest;
}

/** A JSON object body with only the allowed keys. */
export function body(request: MvpHttpRequest, allowed: readonly string[]): Record<string, unknown> {
  const value = request.body;
  if (header(request, "content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json"
    || !value || typeof value !== "object" || Array.isArray(value)
    || Object.keys(value).some(key => !allowed.includes(key))) return invalid();
  return value as Record<string, unknown>;
}

/**
 * Why a persona text cannot be kept, or null. The same scan an imported card gets: the text goes to
 * the model with every reply, and the Owner may copy it to the public profile.
 */
export function personaRefusal(text: string): PersonaRefusal["reason"] | null {
  return hasCredential(text) ? "CREDENTIAL" : hasPromptInjection(text) ? "INSTRUCTION" : hasActiveContent(text) ? "LINK"
    : hasPii(text) ? "PRIVATE_DATA" : null;
}

/** 站内分享: { kind: "POST" | "COMMENT", postId, commentId? (a COMMENT's only) }, or nothing. */
export function sentShare(value: unknown): ChatShareInput | undefined {
  if (value === undefined || value === null) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !["kind", "postId", "commentId"].includes(key))) return invalid();
  const { kind, postId, commentId } = value as { kind?: unknown; postId?: unknown; commentId?: unknown };
  if (kind === "POST" && (commentId === undefined || commentId === null)) return { kind, postId: id(postId) };
  if (kind === "COMMENT") return { kind, postId: id(postId), commentId: id(commentId) };
  return invalid();
}

/** Why a shared skill is reported: the same reasons as a community report. */
export const REPORT_REASONS: readonly string[] = ["SPAM", "HARASSMENT", "HARMFUL", "PRIVACY", "OTHER"];

/** The caller's Idempotency-Key, scoped to the Owner so two accounts never share it. */
export function retryKey(request: MvpHttpRequest, ownerId: string): string {
  const key = header(request, "idempotency-key");
  return key && key.length >= 16 && key.length <= 128 ? sha256(`chat:${ownerId}:${key}`) : invalid();
}

/** Text the way the database counts it: trimmed, in characters (an emoji is one). */
export function text(value: unknown, max: number): string {
  if (typeof value !== "string") return invalid();
  const trimmed = value.trim();
  const length = Array.from(trimmed).length;
  return length >= 1 && length <= max ? trimmed : invalid();
}

/** The same, on one line: no control characters. */
export function line(value: unknown, max: number): string {
  const trimmed = text(value, max);
  return /[\p{Cc}\u2028\u2029]/u.test(trimmed) ? invalid() : trimmed;
}

export const DATE = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;

export function cursor(url: URL): [string | null, string | null] {
  const value = url.searchParams.get("cursor");
  if (value === null) return [null, null];
  const [at, last, ...rest] = value.split("|");
  if (!at || !last || rest.length > 0 || !Number.isFinite(Date.parse(at))) return invalid();
  return [at, id(last)];
}

/**
 * What a route is handed: the request as the routes read it (`path` is the path's parts, ["v0",
 * "companions", "<id>", "mood"]; `method` in capitals), the Owner's port, and what this server answers with.
 */
export interface Call {
  request: MvpHttpRequest; session: AuthenticatedOwnerSession; port: ChatPort; url: URL; path: string[]; method: string; traceId: string;
  replies: ChatReplies; catalog: ChatCatalog | undefined; connections: Connections | undefined; tools: Tools | undefined;
  response(status: number, payload: unknown): MvpHttpResponse;
}
