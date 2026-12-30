/** What a route is handed, and what the routes of several modules do alike. */
import type { ChatShareInput } from "../../../contracts/chat.ts";
import type { ChatCatalog } from "../chat/models.ts";
import type { ChatPort } from "../chat/port.ts";
import type { ChatReplies } from "../chat/replies.ts";
import type { Connections } from "../connections/model.ts";
import type { AuthenticatedOwnerSession } from "./session.ts";
import type { Tools } from "../tools/box.ts";
import { header, id, invalid, isObject, retryKey } from "./fields.ts";
import { RequestProblem, type MvpHttpRequest, type MvpHttpResponse } from "./http.ts";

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

/** 站内分享: { kind: "POST" | "COMMENT", postId, commentId? (a COMMENT's only) }, or nothing. */
export function sentShare(value: unknown): ChatShareInput | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isObject(value) || Object.keys(value).some(key => !["kind", "postId", "commentId"].includes(key))) return invalid();
  const { kind, postId, commentId } = value;
  if (kind === "POST" && (commentId === undefined || commentId === null)) return { kind, postId: id(postId) };
  if (kind === "COMMENT") return { kind, postId: id(postId), commentId: id(commentId) };
  return invalid();
}

/** Why something is reported: in the community, in a chat, in 私信, on the shelf of shared skills. */
export const REPORT_REASONS: readonly string[] = ["SPAM", "HARASSMENT", "HARMFUL", "PRIVACY", "OTHER"];

/**
 * What a route is handed: the request as the routes read it (`path` is the path's parts, ["v0",
 * "companions", "<id>", "mood"]; `method` in capitals), the Owner's port, and what this server answers with.
 */
export interface Call {
  request: MvpHttpRequest; session: AuthenticatedOwnerSession; port: ChatPort; url: URL; path: string[]; method: string; traceId: string;
  replies: ChatReplies; catalog: ChatCatalog | undefined; connections: Connections | undefined; tools: Tools | undefined;
  response(status: number, payload: unknown): MvpHttpResponse;
}

/** The same for the routes of http/mvp-api.ts: `params` are the parts of the path its pattern names. */
export interface RouteContext {
  readonly request: MvpHttpRequest;
  readonly query: URLSearchParams;
  readonly params: readonly (string | undefined)[];
  readonly session: AuthenticatedOwnerSession;
  readonly id: () => string;
}
/** A handler returns [status, body]; an undefined body means the resource was not found. */
export type Handler = (context: RouteContext) => Promise<readonly [status: number, body: unknown]>;

/** The Idempotency-Key those routes cannot do without; `scope`: what it is for. */
export function idempotencyHash({ request, session }: RouteContext, scope: string): string {
  if (header(request, "idempotency-key") === undefined) throw new RequestProblem(400, "IDEMPOTENCY_KEY_REQUIRED", "Idempotency-Key is required.");
  return retryKey(request, scope, session.ownerId);
}
