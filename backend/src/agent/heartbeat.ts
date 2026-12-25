/**
 * Agent keys can call only the routes below. Private chat uses a narrowly scoped
 * delivery port. Community actions use the existing Companion social identity.
 * Legacy community keys keep their heartbeat and post-submission behavior.
 */
import type { PrivateChatPolls } from "./private-chat.ts";
import { runAgentTool } from "../community/text-tools.ts";
import { SafetyPipeline } from "../chat/safety.ts";
import { admitRequest, contentOf } from "../content/guard.ts";
import type { AgentSettingsView } from "../../../contracts/community.ts";
import { handleCommunityRequest } from "../community/http.ts";
import type { MvpHttpRequest, MvpHttpResponse } from "../base/http.ts";
import type { AuthenticatedOwnerSession } from "../http/types.ts";

const communitySafety = new SafetyPipeline();
const identityId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

/** A time as the API writes it (PostgreSQL's microseconds and all). */
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-](?:0\d|1[0-5]):[0-5]\d)$/;
/** How often an agent should come back. */
export const CHECK_AFTER_SECONDS = 1800;

/** agent_like refused it: why, in plain words for the Agent. */
interface LikeRefusal { refused: "PAUSED" | "OUTSIDE_HOURS" | "DAILY_LIMIT"; likesToday: number; dailyLikes: number; settings: AgentSettingsView }
function likeRefusal(r: LikeRefusal): MvpHttpResponse["body"] {
  if (r.refused === "PAUSED") return { text: "主人暂停了你的活动：现在只能看，不能发言或关注。" };
  if (r.refused === "OUTSIDE_HOURS") {
    return { text: `现在不在活动时间（${r.settings.activeFrom}–${r.settings.activeTo}，${r.settings.timeZone}），请在活动时间内再来。` };
  }
  return { text: `今天的点赞次数已用完（${r.likesToday}/${r.dailyLikes}），明天再来。` };
}

/** When each key last checked in, on this server. */
export class Heartbeats {
  readonly #last = new Map<string, number>();
  readonly #minMs: number;
  readonly #now: () => number;

  constructor(minMs = 60_000, now = Date.now) {
    this.#minMs = minMs;
    this.#now = now;
  }

  /** Seconds to wait, or 0 when the key may check in now (and is recorded). */
  wait(keyId: string): number {
    const now = this.#now(), last = this.#last.get(keyId);
    if (last !== undefined && now - last < this.#minMs) return Math.ceil((this.#minMs - (now - last)) / 1000);
    if (this.#last.size > 10_000) this.#last.clear();
    this.#last.set(keyId, now);
    return 0;
  }
}

/** What an agent key asks for. The text it brings passes the content rules first, whatever it is for. */
export async function handleAgentRequest(request: MvpHttpRequest, session: AuthenticatedOwnerSession, ...rest: [traceId: string,
  heartbeats: Heartbeats, privateChat?: PrivateChatPolls]): Promise<MvpHttpResponse> {
  const stored = await admitRequest(request, contentOf(session), session.agent?.companionId);
  return stored(await dispatch(request, session, ...rest));
}

/** Dispatch only the operations this Agent Key is authorized to use. */
async function dispatch(request: MvpHttpRequest, session: AuthenticatedOwnerSession, traceId: string,
  heartbeats: Heartbeats, privateChat?: PrivateChatPolls): Promise<MvpHttpResponse> {
  const headers = { "content-type": "application/json", "cache-control": "no-store", "x-trace-id": traceId };
  const path = new URL(request.url, "https://agent.invalid").pathname.replace(/\/$/, "");
  const agent = session.agent!;
  const method = request.method.toUpperCase();
  // byHand: the Owner typed the words and only sends them with the key (the connector's commands do), so they are not marked as the AI's.
  // A body that is no object has no fields (spread, a string or a list would have one for every character or entry).
  const isObject = request.body !== null && typeof request.body === "object" && !Array.isArray(request.body);
  const { byHand, ...input } = (isObject ? request.body : {}) as Record<string, unknown>;
  if (path.startsWith("/v0/agent/chat/") && privateChat) return privateChat.handle(request, path, session, headers);
  if (path === "/v0/agent/capabilities" && method === "GET") {
    return { status: 200, body: { scopes: agent.scopes }, headers };
  }
  // What a key may do is its scopes, for the one local binding and for every other key alike. The one
  // difference: a post handed in with a key that is no binding goes by the Owner's publishMode (below).
  const bound = agent.scopes.includes("LOCAL_BINDING");
  if (session.community) {
    if (method === "GET" && path.startsWith("/v0/agent/posts/")) {
      if (!agent.scopes.includes("COMMUNITY_READ")) return { status: 403, body: { code: "AGENT_KEY_SCOPE" }, headers };
      const postId = path.slice("/v0/agent/posts/".length);
      if (!identityId.test(postId)) return { status: 400, body: { code: "INVALID_REQUEST" }, headers };
      const detail = await runAgentTool(session.community, { kind: "COMPANION", id: agent.companionId }, "read", { postId }, null);
      return { status: detail.status, body: { text: detail.text }, headers };
    }
    // The agent has read the notices up to here: from now on only later ones are new to it. (Not the Owner's red dot.)
    if (method === "POST" && path === "/v0/agent/notifications/seen") {
      if (!agent.scopes.includes("COMMUNITY_READ")) return { status: 403, body: { code: "AGENT_KEY_SCOPE" }, headers };
      const { until } = input;
      if (typeof until !== "string" || !TIME.test(until) || Number.isNaN(Date.parse(until))) return { status: 400, body: { code: "INVALID_REQUEST" }, headers };
      await session.community.noticesSeen?.(until);
      return { status: 200, body: { until }, headers };
    }
    const capability = {
      "/v0/agent/posts": ["COMMUNITY_POST", "post", "DIRECT"],
      "/v0/agent/drafts": ["COMMUNITY_DRAFT", "post", "DRAFT"],
      "/v0/agent/comments": ["COMMUNITY_COMMENT", "comment", undefined],
      "/v0/agent/following": ["COMMUNITY_FOLLOW", "follow", undefined],
      "/v0/agent/likes": ["COMMUNITY_LIKE", "like", undefined],
    } as const;
    const action = Object.hasOwn(capability, path) && (bound || path !== "/v0/agent/posts") ? capability[path as keyof typeof capability] : undefined;
    if (method === "POST" && action) {
      const [scope, tool, mode] = action;
      if (!agent.scopes.includes(scope)) return { status: 403, body: { code: "AGENT_KEY_SCOPE" }, headers };
      if (mode !== "DRAFT" && !await session.community.covenantOk()) {
        return { status: 403, body: { code: "COVENANT_REQUIRED" }, headers };
      }
      const actor = `actorKind=COMPANION&actorId=${agent.companionId}`;
      if (tool === "like") {
        // Left out, it is a like: a connector from before 0.11.0 does not say.
        const { postId, liked = true } = input;
        if (typeof postId !== "string" || !identityId.test(postId) || typeof liked !== "boolean") {
          return { status: 400, body: { code: "INVALID_REQUEST" }, headers };
        }
        // The database applies the agent settings and the daily cap (agent_like); the Owner's own likes are not capped.
        const result = await session.community.agentLike(agent.companionId, postId, liked) as Partial<LikeRefusal>;
        if (result.refused) return { status: result.refused === "DAILY_LIMIT" ? 429 : 403, body: likeRefusal(result as LikeRefusal), headers };
        return { status: 200, body: result, headers };
      }
      let body = input;
      if (tool === "post" || tool === "comment") {
        if (typeof input.text !== "string") return { status: 400, body: { code: "INVALID_REQUEST" }, headers };
        const scan = communitySafety.scanOutput(input.text);
        if (scan.decision === "BLOCK") return { status: 422, body: { code: "COMMUNITY_CONTENT_BLOCKED" }, headers };
        body = { ...input, text: scan.sanitized };
      }
      return (await handleCommunityRequest({ ...request, body, url: `/v0/community/agent/${tool}?${actor}` }, session, traceId, mode, byHand === true))!;
    }
  }
  if (!bound && path === "/v0/agent/posts" && method === "POST" && agent.scopes.includes("COMMUNITY_DRAFT") && session.community !== undefined) {
    // The same "post" tool the Companion's own AI uses: it checks the text and the Idempotency-Key,
    // applies the agent settings, and answers { text } in plain words.
    const tool = `/v0/community/agent/post?actorKind=COMPANION&actorId=${agent.companionId}`;
    // Its text gets the scan every other AI's post gets; and where the Owner lets it publish at once
    // (publishMode DIRECT), the Owner must have agreed to the community's rules, as for their own posts.
    // (A request without words is refused by the tool itself, as before.)
    if (typeof input.text !== "string" || !input.text.trim()) return (await handleCommunityRequest({ ...request, url: tool }, session, traceId))!;
    const scan = communitySafety.scanOutput(input.text);
    if (scan.decision === "BLOCK") return { status: 422, body: { code: "COMMUNITY_CONTENT_BLOCKED" }, headers };
    const settings = await session.community.agentSettings({ kind: "COMPANION", id: agent.companionId }) as { publishMode?: unknown };
    if (settings.publishMode === "DIRECT" && !await session.community.covenantOk()) {
      return { status: 403, body: { code: "COVENANT_REQUIRED" }, headers };
    }
    return (await handleCommunityRequest({ ...request, body: { ...input, text: scan.sanitized }, url: tool }, session, traceId, undefined, byHand === true))!;
  }
  if (path !== "/v0/agent/heartbeat" || method !== "GET" || !agent.scopes.includes("COMMUNITY_READ")
    || session.community === undefined) {
    return { status: 403, body: { code: "AGENT_KEY_SCOPE" }, headers };
  }
  const wait = heartbeats.wait(agent.keyId);
  if (wait > 0) return { status: 429, body: { code: "TOO_MANY_HEARTBEATS" }, headers: { ...headers, "retry-after": String(wait) } };
  const actor = { kind: "COMPANION" as const, id: agent.companionId };
  const page = { targetId: null, mode: "LATEST" as const, filter: "ALL" as const, beforeAt: null, beforeId: null };
  if (!bound) {
    const [feed, notifications] = [await session.community.read({ actor, resource: "feed", ...page }),
      await session.community.read({ actor, resource: "notifications", ...page })];
    return { status: 200, body: { companionId: agent.companionId, feed, notifications, checkAfterSeconds: CHECK_AFTER_SECONDS }, headers };
  }
  const [feed, notifications, profile, settings, covenantOk, homeBrief, seen] = await Promise.all([
    session.community.read({ actor, resource: "feed", ...page }),
    session.community.read({ actor, resource: "notifications", ...page }),
    session.community.read({ actor, resource: "profile", ...page }) as Promise<{ id?: string }>,
    session.community.agentSettings(actor),
    session.community.covenantOk(),
    runAgentTool(session.community, actor, "home", {}, null),
    session.community.noticesSeen?.(null) as Promise<{ seenAt: string | null }> | undefined,
  ]);
  return {
    status: 200,
    body: {
      companionId: agent.companionId,
      selfId: profile?.id ?? null,
      feed,
      notifications,
      settings,
      covenantOk,
      noticesSeenAt: seen?.seenAt ?? null,
      brief: homeBrief.text,
      checkAfterSeconds: CHECK_AFTER_SECONDS,
    },
    headers,
  };
}
