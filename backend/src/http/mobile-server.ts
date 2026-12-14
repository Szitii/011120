import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { Connections } from "../connections/model.ts";
import type { Tools } from "../tools/box.ts";
import { MAX_IMPORT_BYTES } from "../companion-import/policy.ts";
import { MAX_CHAT_LOG_BYTES } from "../chat-log/parse.ts";
import { MAX_VOICE_REQUEST_BYTES } from "../chat/http.ts";
import type { ChatCatalog } from "../chat/models.ts";
import { ChatReplies, devChatModel } from "../chat/replies.ts";
import { devCloner, devSpeaker, devTranscriber, VoiceCatalog, Voices } from "../chat/voices.ts";
import { MvpApiBoundary } from "./mvp-api.ts";
import { VERSION } from "../version.ts";
import type { databaseHealth } from "./health.ts";
import type { MvpHttpRequest, OwnerSessionResolver } from "./types.ts";

// The largest body any route takes is a voice message (a minute of audio, base64 in JSON); every route caps its own fields.
const MAX_BODY_BYTES = Math.max(MAX_IMPORT_BYTES, MAX_VOICE_REQUEST_BYTES);
// Except a chat export, which is a whole file: only the two routes that read one take that much.
const CHAT_LOG_ROUTE = /^\/v0\/(?:chat-logs\/speakers|companion-imports\/chat-log)\/?(?:\?|$)/;
// Room for the JSON around the text and for the escapes inside it.
const MAX_CHAT_LOG_BODY_BYTES = MAX_CHAT_LOG_BYTES + 512 * 1024;
const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, content-type, idempotency-key, if-match, range, x-trace-id",
  "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
  "access-control-expose-headers": "accept-ranges, content-length, content-range, x-trace-id",
};
// status and title per transport failure; anything else is a 500 TRANSPORT_ERROR.
const TRANSPORT_PROBLEMS: Readonly<Record<string, readonly [number, string]>> = {
  REQUEST_TOO_LARGE: [413, "Request body is too large."],
  INVALID_JSON: [400, "Request body must contain valid JSON."],
  TRANSPORT_ERROR: [500, "The mobile HTTP host could not complete the request."],
};

// A body over its limit is read to its end and thrown away, so the sender gets the 413 (answering in the
// middle of an upload breaks the connection instead, and an app cannot tell that from no network). Up to
// this much; past it the connection is broken after all.
const MAX_DISCARDED_BYTES = 32 * 1024 * 1024;

const collectBody = async (request: IncomingMessage): Promise<unknown> => {
  const chunks: Buffer[] = [];
  const most = request.method === "POST" && CHAT_LOG_ROUTE.test(request.url ?? "") ? MAX_CHAT_LOG_BODY_BYTES : MAX_BODY_BYTES;
  let bytes = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > MAX_DISCARDED_BYTES) throw new Error("REQUEST_TOO_LARGE");
    if (bytes > most) chunks.length = 0;
    else chunks.push(buffer);
  }
  if (bytes > most) throw new Error("REQUEST_TOO_LARGE");
  const raw = Buffer.concat(chunks).toString("utf8");
  if (raw.trim() === "") return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new Error("INVALID_JSON");
  }
};

const toBoundaryRequest = async (request: IncomingMessage, gone: AbortSignal): Promise<MvpHttpRequest> => ({
  gone,
  method: request.method ?? "GET",
  url: request.url ?? "/",
  headers: Object.fromEntries(
    Object.entries(request.headers).map(([name, value]) => [name, Array.isArray(value) ? value.join(", ") : value]),
  ),
  body: await collectBody(request),
});

const writeJson = (
  response: ServerResponse,
  status: number,
  body: unknown,
  headers: Readonly<Record<string, string>> = {},
): void => {
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...CORS_HEADERS, ...headers });
  // Audio (a voice message) goes out as it is; everything else is JSON.
  response.end(body instanceof Uint8Array ? body : JSON.stringify(body));
};

const writeTransportProblem = (response: ServerResponse, error: unknown): void => {
  const known = error instanceof Error && Object.hasOwn(TRANSPORT_PROBLEMS, error.message);
  const code = known ? (error as Error).message : "TRANSPORT_ERROR";
  const [status, title] = TRANSPORT_PROBLEMS[code]!;
  writeJson(response, status, {
    type: `urn:companion-social:problem:${code.toLowerCase().replaceAll("_", "-")}`,
    title,
    status,
    code,
    messageClass: status === 500 ? "INTERNAL" : "VALIDATION",
    retryHint: status === 500 ? "RETRY_SAME_REQUEST" : "DO_NOT_RETRY",
    traceId: "mobile-transport",
  }, { "content-type": "application/problem+json" });
};

/**
 * One HTTP host for both the dev token resolver and the Supabase resolver. Chat replies: the dev
 * host answers with a fixed fake reply (and silent voice messages); the Supabase host has no model
 * yet, so replies end as UNAVAILABLE ("coming soon") until a model is connected.
 */
export const createMobileHttpServer = (
  sessions: OwnerSessionResolver,
  mode: "stage1-mobile-dev" | "supabase-auth",
  chat: { readonly replies: ChatReplies; readonly catalog?: ChatCatalog; readonly connections?: Connections; readonly tools?: Tools } =
    { replies: mode === "stage1-mobile-dev" ? new ChatReplies(devChatModel, undefined, new Voices(VoiceCatalog.load(), devSpeaker, devTranscriber, devCloner)) : new ChatReplies() },
  /** Whether the database answers (databaseHealth); without it /healthz only says that the server is up. */
  health?: ReturnType<typeof databaseHealth>,
) => {
  const api = new MvpApiBoundary({
    sessions,
    replies: chat.replies,
    ...(chat.catalog === undefined ? {} : { catalog: chat.catalog }),
    ...(chat.connections === undefined ? {} : { connections: chat.connections }),
    ...(chat.tools === undefined ? {} : { tools: chat.tools }),
  });

  return createServer(async (request, response) => {
    if (request.method === "OPTIONS") {
      response.writeHead(204, CORS_HEADERS).end();
      return;
    }
    if (request.url === "/healthz") {
      const { ok, database } = health === undefined ? { ok: true, database: undefined } : await health();
      writeJson(response, ok ? 200 : 503, { ok, mode, version: VERSION, ...(database === undefined ? {} : { database }) });
      return;
    }
    const gone = new AbortController();
    response.once("close", () => { if (!response.writableEnded) gone.abort(); });
    try {
      const result = await api.handle(await toBoundaryRequest(request, gone.signal));
      writeJson(response, result.status, result.body, result.headers);
    } catch (error) {
      writeTransportProblem(response, error);
    }
  });
};
