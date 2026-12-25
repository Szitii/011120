import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { CONNECTOR_PACKAGE, CONNECTOR_ROUTE } from "../agent/connector-package.ts";
import { BillingDoor, STORE_ROUTE } from "../billing/http.ts";
import type { Connections } from "../connections/model.ts";
import type { Tools } from "../tools/box.ts";
import { MAX_IMPORT_BYTES } from "../companion-import/policy.ts";
import { MAX_CHAT_LOG_BYTES } from "../chat-log/parse.ts";
import { MAX_VOICE_REQUEST_BYTES } from "../chat/http.ts";
import type { ChatCatalog } from "../chat/models.ts";
import { ChatReplies } from "../chat/replies.ts";
import { devChatModel } from "../chat/dev-model.ts";
import { devCloner, devSpeaker, devTranscriber, VoiceCatalog, Voices } from "../chat/voices.ts";
import { logFault } from "../errors/fault-log.ts";
import { MCP_ROUTE } from "../mcp/server.ts";
import { MvpApiBoundary } from "./mvp-api.ts";
import { VERSION } from "../version.ts";
import type { databaseHealth } from "./health.ts";
import { addressOf, BodyRoom, Leftovers, Line, RequestLimits, type BodyShare } from "./limits.ts";
import { mapError } from "./problem.ts";
import { RequestProblem, type MvpHttpRequest } from "../base/http.ts";
import type { OwnerSessionResolver } from "../base/session.ts";

/**
 * How large a body a route takes. What is written by hand fits in 64 KB: the longest is a persona in its
 * older fields with the example dialogue, 5,100 characters, 60 KB when each is an emoji sent as two \u
 * escapes. The limit is there because the content rules read a whole text before its route looks at it,
 * and while they do, everybody else waits.
 */
const MAX_BODY_BYTES = 64 * 1024;
/** A chat export is a whole file; there is room for the JSON around the text and for the escapes inside it. */
const EXPORT_ROUTE = /^\/v0\/(?:chat-logs\/speakers|companion-imports\/(?:chat-log|ai-chat))\/?(?:\?|$)/;
/** They are read one at a time (Line), and up to this size in a line of their own: nobody with an hour of talk waits for the years of others. */
const SHORT_EXPORT_BYTES = 512 * 1024;
const LARGER_BODIES: readonly (readonly [path: RegExp, bytes: number])[] = [
  // A minute of audio, base64 in JSON; a character card, whatever its spacing; a moving letter.
  [/^\/v0\/(?:chats\/[\w-]+\/voice|voices|companion-imports(?:\/letter)?)\/?(?:\?|$)/, Math.max(MAX_IMPORT_BYTES, MAX_VOICE_REQUEST_BYTES)],
  // The Owner's own agent may answer with 24,000 characters: 144 KB when it escapes them.
  [/^\/v0\/agent\/chat\/reply\/?(?:\?|$)/, 160 * 1024],
  [EXPORT_ROUTE, MAX_CHAT_LOG_BYTES + 512 * 1024],
];
const mostBytes = (request: IncomingMessage): number =>
  (request.method === "POST" ? LARGER_BODIES.find(([path]) => path.test(request.url ?? ""))?.[1] : undefined) ?? MAX_BODY_BYTES;
const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, content-type, idempotency-key, if-match, range, x-trace-id",
  "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
  "access-control-expose-headers": "accept-ranges, content-length, content-range, retry-after, x-trace-id",
};
/** How long a request may take to arrive, body and all: 4.5 MB over a poor phone line. (Not how long its answer may take.) */
const REQUEST_ARRIVES_MS = 120_000;
const HEADERS_ARRIVE_MS = 20_000;
/** How long a quiet connection stays open: longer than the proxy in front keeps one, or it sends a request into one that is just being closed. */
const KEEP_ALIVE_MS = 120_000;
/** How long a browser may remember what OPTIONS said of an address: two hours, the longest Chrome keeps it. Not told, it asks again every few seconds. */
const PREFLIGHT_SECONDS = "7200";

const tooLarge = (): RequestProblem => new RequestProblem(413, "REQUEST_TOO_LARGE", "Request body is too large.");

/** A body as it comes in. One that is refused halfway is left in the connection (Leftovers). */
const collectBody = async (request: IncomingMessage, most: number, share: BodyShare, arrived: (bytes: number) => Promise<void>): Promise<unknown> => {
  const chunks: Buffer[] = [];
  let bytes = 0;
  await new Promise<void>((resolve, reject) => {
    // The caller hung up halfway: nobody reads this answer.
    const left = (): void => { reject(new RequestProblem(400, "INVALID_REQUEST", "The request body did not arrive.")); };
    const take = (chunk: Buffer): void => {
      try {
        bytes += chunk.length;
        if (bytes > most) throw tooLarge();
        share.arrived(chunk.length);
        chunks.push(chunk);
      } catch (error) {
        request.off("data", take).pause();
        reject(error);
      }
    };
    if (request.destroyed) left();
    else request.on("data", take).once("end", resolve).once("error", left).once("close", left);
  });
  await arrived(bytes);
  const raw = Buffer.concat(chunks).toString("utf8");
  if (raw.trim() === "") return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new RequestProblem(400, "INVALID_JSON", "Request body must contain valid JSON.");
  }
};

interface Exports { readonly short: Line; readonly long: Line }

/**
 * The body of a request, not read yet: the API asks for it once it knows who is asking. Until then it
 * waits in the connection, and a request that is refused before that never has its body in memory. A chat
 * export waits for its turn once it is here (`exports`). `free` gives its room back, and its turn to the
 * next one, when the request has been answered.
 */
const pendingBody = (request: IncomingMessage, room: BodyRoom, exports: Exports, leftovers: Leftovers, gone: AbortSignal) => {
  let share: BodyShare | undefined, next: (() => void) | undefined;
  const read = async (who: string): Promise<unknown> => {
    const length = request.headers["content-length"];
    if (length === undefined && request.headers["transfer-encoding"] === undefined) return undefined;
    const most = mostBytes(request);
    // One that does not say how long it is may be as long as is allowed; one that says too much is not begun.
    const bytes = length === undefined ? most : Number(length);
    if (bytes > most) {
      // Whoever comes to the MCP door may have no key at all, and to a store's door nobody has signed in: they keep nothing waiting.
      if (request.url !== "/mcp" && !STORE_ROUTE.test(request.url ?? "")) await leftovers.outlast(request);
      throw tooLarge();
    }
    share = room.take(who, bytes);
    return collectBody(request, most, share, async arrived => {
      if (!EXPORT_ROUTE.test(request.url ?? "")) return;
      next = await (arrived <= SHORT_EXPORT_BYTES ? exports.short : exports.long).turn(who, gone);
      if (gone.aborted) throw new RequestProblem(400, "INVALID_REQUEST", "The caller hung up.");
    });
  };
  return { read, free: () => { share?.free(); next?.(); } };
};

const toBoundaryRequest = (request: IncomingMessage, url: string, gone: AbortSignal, address: string, read: (who: string) => Promise<unknown>): MvpHttpRequest => ({
  gone,
  address,
  read,
  method: request.method ?? "GET",
  url,
  headers: Object.fromEntries(
    Object.entries(request.headers).map(([name, value]) => [name, Array.isArray(value) ? value.join(", ") : value]),
  ),
});

const pack = promisify(gzip);
/** An answer shorter than this fits in one packet either way. */
const PACK_FROM_BYTES = 1024;
const takesGzip = (request: IncomingMessage): boolean => String(request.headers["accept-encoding"] ?? "").toLowerCase().split(",").some(one => {
  const [name, q = "1"] = one.replaceAll(" ", "").split(";q=");
  return name === "gzip" && Number(q) > 0;
});

/**
 * JSON goes out packed to whoever takes it so: a chat is asked for again every few seconds, and is a quarter of
 * its size then (the lightest level does nearly as well as the others, and takes no time). Audio (a voice
 * message) goes out as it is: it is packed already, and may be asked for in parts.
 */
const writeJson = async (
  response: ServerResponse,
  status: number,
  body: unknown,
  headers: Readonly<Record<string, string>> = {},
): Promise<void> => {
  // Made before the head is sent: what cannot be written as JSON must not have been a 200.
  const plain = body instanceof Uint8Array ? body : JSON.stringify(body);
  const long = typeof plain === "string" && Buffer.byteLength(plain) >= PACK_FROM_BYTES;
  const packed = long && takesGzip(response.req) ? await pack(plain, { level: 1 }) : undefined;
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...CORS_HEADERS, ...headers,
    ...(long ? { vary: "accept-encoding" } : {}), ...(packed === undefined ? {} : { "content-encoding": "gzip" }) });
  response.end(packed ?? plain);
};

/** The API answers its own failures; this is for one of the host itself. */
const writeTransportProblem = (response: ServerResponse, traceId: string): Promise<void> =>
  writeJson(response, 500, {
    type: "urn:companion-social:problem:transport-error",
    title: "The mobile HTTP host could not complete the request.",
    status: 500,
    code: "TRANSPORT_ERROR",
    messageClass: "INTERNAL",
    retryHint: "RETRY_SAME_REQUEST",
    traceId,
  }, { "content-type": "application/problem+json" });

/**
 * One HTTP host for both the dev token resolver and the Supabase resolver. Chat replies: the dev
 * host answers with a fixed fake reply (and silent voice messages); the Supabase host has no model
 * yet, so replies end as UNAVAILABLE ("coming soon") until a model is connected.
 */
export const createMobileHttpServer = (
  sessions: OwnerSessionResolver,
  mode: "stage1-mobile-dev" | "supabase-auth",
  chat: { readonly replies: ChatReplies; readonly catalog?: ChatCatalog; readonly connections?: Connections; readonly tools?: Tools;
    /** Whether the platform's models answer (ModelHealth). /healthz tells it, whatever `ok` says: another server would ask the same company. */
    readonly model?: (() => "UP" | "DOWN") | undefined } =
    { replies: mode === "stage1-mobile-dev" ? new ChatReplies(devChatModel, undefined, new Voices(VoiceCatalog.load(), devSpeaker, devTranscriber, devCloner)) : new ChatReplies() },
  /** Whether the database and the sign-in service answer (databaseHealth); without it /healthz only says that the server is up. */
  health?: ReturnType<typeof databaseHealth>,
  /** Requests come through Fly's proxy, which says where each is from (addressOf). */
  behindFly = false,
  /** Told of every answer of 500 and 503: which route, and the code the app got (errors/faults.ts). */
  onFault?: (what: string) => void,
  /** Buying; closed (404) without a store. */
  billing = new BillingDoor(),
) => {
  const room = new BodyRoom(), exports: Exports = { short: new Line(), long: new Line() }, leftovers = new Leftovers(), limits = new RequestLimits();
  const api = new MvpApiBoundary({
    sessions,
    limits,
    replies: chat.replies,
    ...(chat.catalog === undefined ? {} : { catalog: chat.catalog }),
    ...(chat.connections === undefined ? {} : { connections: chat.connections }),
    ...(chat.tools === undefined ? {} : { tools: chat.tools }),
    billing,
  });

  return createServer({ requestTimeout: REQUEST_ARRIVES_MS, headersTimeout: HEADERS_ARRIVE_MS, keepAliveTimeout: KEEP_ALIVE_MS }, async (request, response) => {
    if (request.method === "OPTIONS") {
      leftovers.drop(request);
      response.writeHead(204, { ...CORS_HEADERS, "access-control-max-age": PREFLIGHT_SECONDS }).end();
      return;
    }
    if (request.url === "/healthz") {
      const { ok, ...found } = health === undefined ? { ok: true } : await health();
      leftovers.drop(request);
      await writeJson(response, ok ? 200 : 503, { ok, mode, version: VERSION, ...found, ...(chat.model === undefined ? {} : { model: chat.model() }) });
      return;
    }
    const url = request.url ?? "/";
    if (request.method === "GET" && CONNECTOR_ROUTE.test(url)) {
      leftovers.drop(request);
      try {
        // Anybody may have it, but not again and again: it is the largest answer to somebody who is not signed in.
        limits.unsigned(addressOf(request, behindFly));
      } catch (error) {
        const { status, body, headers } = mapError(error, randomUUID());
        await writeJson(response, status, body, headers);
        return;
      }
      response.writeHead(200, { "content-type": "application/gzip", "cache-control": "no-store" }).end(CONNECTOR_PACKAGE);
      return;
    }
    // An agent key in an address is for the MCP door alone: whatever else here notes which route was asked for finds none.
    if (MCP_ROUTE.test(url)) request.url = "/mcp";
    const gone = new AbortController();
    response.once("close", () => { if (!response.writableEnded) gone.abort(); });
    const store = STORE_ROUTE.test(url), body = pendingBody(request, room, exports, leftovers, gone.signal);
    const route = () => `${request.method} ${request.url?.split("?", 1)[0]}`;
    try {
      const asked = toBoundaryRequest(request, url, gone.signal, addressOf(request, behindFly), body.read);
      // A store's own notices are signed, not signed in.
      const result = await (store ? billing.notice(asked, (error, traceId) => mapError(error, traceId, "POST /store/apple")) : api.handle(asked));
      if (result.status === 500 || result.status === 503) {
        onFault?.(`${route()} ${result.status} ${(result.body as { code?: unknown } | undefined)?.code}`);
      }
      leftovers.drop(request);
      await writeJson(response, result.status, result.body, result.headers);
    } catch (error) {
      const traceId = randomUUID();
      logFault(error, { traceId, status: 500, route: route() });
      onFault?.(`${route()} 500 TRANSPORT_ERROR`);
      if (response.headersSent) response.destroy();
      else await writeTransportProblem(response, traceId);
    } finally {
      body.free();
    }
  });
};
