/**
 * The front door of the API: who is asking, whether the account may, the limits, reading the body and the content
 * rules, and then the module that answers. An error thrown anywhere on the way becomes an answer here (problem.ts).
 */
import { randomUUID } from "node:crypto";
import { handleOwnerRequest } from "./routes.ts";
import { PrivateChatPolls } from "../agent/private-chat.ts";
import { handleAgentRequest, Heartbeats } from "../agent/heartbeat.ts";
import { MCP_ROUTE, McpDoor } from "../mcp/server.ts";
import type { Connections } from "../connections/model.ts";
import type { Tools } from "../tools/box.ts";
import type { ChatCatalog } from "../chat/models.ts";
import { ChatReplies } from "../chat/replies.ts";
import type { BillingDoor } from "../billing/http.ts";
import { handleCommunityRequest } from "../community/http.ts";
import { parserMetadata } from "../companion-import/parser.ts";
import { admitRequest, contentOf } from "../content/guard.ts";
import { CHAT_LOG_PARSER_VERSION } from "../chat-log/twin.ts";
import { AI_CHAT_PARSER_VERSION } from "../companion-import/ai-chat.ts";
import { LETTER_PARSER_VERSION } from "../companion-import/letter.ts";
import { callerOf, RequestLimits } from "./limits.ts";
import { ApiAuthenticationError, NOT_FOUND, OwnerSessionError, RequestProblem, type MvpHttpRequest, type MvpHttpResponse } from "../base/http.ts";
import type { AuthenticatedOwnerSession, OwnerSessionResolver } from "../base/session.ts";
import { problem, json, mapError, wholeProblem } from "./problem.ts";
import { invalid, header } from "../base/fields.ts";
import type { Handler } from "../base/route.ts";
import { getIdentityContext, listOwnerCompanions, listWorldItems, projectSocialPersona, getCompanionProfile, listLifeContinuity, listLifeEventInbox, acknowledgeLifeEvent, readLifeEventInbox, getControls, updateControls } from "../owner/http.ts";
import { countingRefusals, createCompanionImport, readChatLogSpeakers, createChatLogImport, createAiChatImport, getLetterRequest, createLetterImport, getCompanionImportReview, approveCompanionImport } from "../companion-import/http.ts";
import { getLegal, acceptLegal } from "../accounts/legal-http.ts";

const authenticate = async (
  request: MvpHttpRequest,
  resolver: OwnerSessionResolver,
  limits: RequestLimits,
): Promise<AuthenticatedOwnerSession> => {
  const match = header(request, "authorization")?.match(/^Bearer ([^\s]+)$/);
  return limits.session(match?.[1], request.address, token => resolver.resolve(token));
};

/** What works through the Owner's owner port. The other paths: routes.ts, community/http.ts, billing/http.ts; an agent key's: agent/heartbeat.ts. */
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
      if (mcp) {
        // To the MCP door a body that is no JSON is no message: it answers in its own protocol.
        const body = sent.read === undefined ? sent.body : await sent.read(sent.address ?? "").catch((error: unknown) => {
          if (error instanceof RequestProblem && error.code === "INVALID_JSON") return undefined;
          throw error;
        });
        return await this.#mcp.handle({ ...sent, body }, traceId);
      }
      // Where an AI app looks for the sign-in page of an MCP server: there is none, the key is all.
      if (sent.url.startsWith("/.well-known/")) return problem(...NOT_FOUND, traceId);
      const url = URL.parse(sent.url, "https://api.companion-social.invalid");
      if (url === null) return invalid("The request address is not valid.");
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
      if (session.agent !== undefined) return wholeProblem(await handleAgentRequest(request, session, traceId, this.#heartbeats, this.#privateChatPolls), traceId);
      // No words of anybody in it, so nothing for the content rules to read.
      const billing = await this.#billing?.handle(request, session, traceId);
      if (billing) return billing;
      const stored = await admitRequest(request, contentOf(session));
      const community = await handleCommunityRequest(request, session, traceId);
      if (community) return wholeProblem(await stored(community), traceId);
      const owned = await handleOwnerRequest(request, session, traceId, this.#replies, this.#catalog, this.#connections, this.#tools);
      if (owned) return wholeProblem(await stored(owned), traceId);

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
