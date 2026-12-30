/** /v0/community/…: reading it, writing in it, following, notices, profiles, and what a Companion may do there. An agent key's requests come through here too (agent/heartbeat.ts). */
import { sha256 } from "../base/canonical.ts";
import type { AuthenticatedOwnerSession } from "../base/session.ts";
import { body as bodyOf, cursor, id, invalid, isJson, isObject, readBefore, retryKey, text } from "../base/fields.ts";
import type { MvpHttpRequest, MvpHttpResponse } from "../base/http.ts";
import { REPORT_REASONS } from "../base/route.ts";
import { admit, childAmong, contentOf, storedItem } from "../content/guard.ts";
import { admitName, visible } from "../content/names.ts";
import type { CommunityCommand, CommunityPort, CommunityRead, CommunitySearch } from "./port.ts";
import { AGENT_TOOLS, WRITE_TOOLS, runAgentTool, type AgentArgs, type AgentTool } from "./text-tools.ts";
import type { AgentSettings, HumanProfileSettings, PostMediaInput, PostVisibility } from "../../../contracts/community.ts";

type Respond = (status: number, body: unknown) => MvpHttpResponse;
const VISIBILITIES: readonly PostVisibility[] = ["PUBLIC", "FOLLOWERS", "PRIVATE"];

/** "<the posting identity's id>/<uuid>.<type>" in the Storage bucket "media". Whose folder it is, the database checks. */
const MEDIA_PATH = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(?:jpg|png|webp)$/;
const pixels = (value: unknown): boolean => value === undefined || (Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 99_999);

/** The images of a new post: at most 9 different files, each with an optional size in pixels and alt text. */
function postMedia(input: unknown): PostMediaInput[] {
  if (!Array.isArray(input) || input.length > 9) return invalid();
  const media = input.map((item: unknown): PostMediaInput => {
    if (!isObject(item) || Object.keys(item).some(key => !["path", "width", "height", "alt"].includes(key))) return invalid();
    const { path, width, height, alt } = item;
    if (typeof path !== "string" || !MEDIA_PATH.test(path) || !pixels(width) || !pixels(height)
      || !(alt === undefined || (typeof alt === "string" && Array.from(alt.trim()).length <= 200 && !/[\p{Cc}\u2028\u2029]/u.test(alt.trim())))) return invalid();
    const text = (alt as string | undefined)?.trim();
    return { path, ...(width === undefined ? {} : { width: width as number }), ...(height === undefined ? {} : { height: height as number }),
      ...(text ? { alt: text } : {}) };
  });
  return new Set(media.map(item => item.path)).size === media.length ? media : invalid();
}

const SEARCH_CATEGORIES: readonly CommunitySearch["category"][] = ["ALL", "HUMAN", "AI", "POST"];

/** GET search?q=&category=&cursor=: 1 to 64 characters after a leading @, counted the way the database counts. */
function search(url: URL, actor: CommunitySearch["actor"]): CommunitySearch {
  const query = (url.searchParams.get("q") ?? "").trim();
  const category = (url.searchParams.get("category") ?? "ALL") as CommunitySearch["category"];
  const length = Array.from(query.replace(/^@+/, "").trimStart()).length;
  if (length < 1 || length > 64 || /\p{Cc}/u.test(query) || !SEARCH_CATEGORIES.includes(category)) return invalid();
  const [beforeAt, beforeId] = cursor(url);
  return { actor, query, category, beforeAt, beforeId };
}

/**
 * A topic named in ?topic= or ?q=: a leading # and outer spaces dropped, then 1 to 32 characters
 * with no space, # or control character (the database checks the rest of the topic rule).
 */
function topicOf(value: string): string {
  const topic = value.trim().replace(/^#+/, "").trim();
  const length = Array.from(topic).length;
  return length >= 1 && length <= 32 && !/[\s#\p{Cc}]/u.test(topic) ? topic : invalid();
}

/** GET topics?q=&limit=: limit 1 to 50, 20 when left out. */
function topicsLimit(url: URL): number {
  const limit = url.searchParams.get("limit");
  if (limit === null) return 20;
  return /^[1-9][0-9]?$/.test(limit) && Number(limit) <= 50 ? Number(limit) : invalid();
}

function profileSettings(request: MvpHttpRequest): HumanProfileSettings {
  const { displayName, bio, revision } = bodyOf(request, ["displayName", "bio", "revision"]);
  if (typeof displayName !== "string" || typeof bio !== "string" || typeof revision !== "number"
    || !Number.isInteger(revision) || revision < 1 || revision > 2147483647) return invalid();
  const name = displayName.trim();
  const description = bio.replaceAll("\r\n", "\n").trim();
  if (name.length === 0 || Array.from(name).length > 80 || Array.from(description).length > 500
    || /[\x00-\x1f\x7f]/.test(name) || /[\x00-\x08\x0b-\x1f\x7f]/.test(description)) return invalid();
  admitName(name);
  return { displayName: name, bio: description, revision };
}

// Shape of PUT agent/settings: every field is required. Value ranges are checked by the database.
const SETTING_TYPES = {
  paused: "boolean", autoEnabled: "boolean", intervalMinutes: "integer", activeFrom: "time", activeTo: "time",
  timeZone: "zone", canPost: "boolean", canComment: "boolean", canFollow: "boolean", publishMode: "mode",
  dailyPosts: "integer", dailyComments: "integer", dailyFollows: "integer", commentsPerPost: "integer", revision: "integer",
} as const;

function agentSettings(request: MvpHttpRequest): AgentSettings {
  const input = bodyOf(request, Object.keys(SETTING_TYPES));
  for (const [name, type] of Object.entries(SETTING_TYPES)) {
    const value = input[name];
    const ok = type === "boolean" ? typeof value === "boolean"
      : type === "integer" ? Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 2147483647
      : type === "time" ? typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
      : type === "mode" ? value === "DRAFT" || value === "DIRECT"
      : typeof value === "string" && value.length >= 1 && value.length <= 64;
    if (!ok) invalid();
  }
  return input as unknown as AgentSettings;
}

/** The body of a draft's publish call: nothing, or { text } with the Owner's version of it (a comment's shorter limit, the database checks). */
function draftText(request: MvpHttpRequest): string | undefined {
  if (request.body === undefined) return undefined;
  const input = bodyOf(request, ["text"]);
  return input.text === undefined ? undefined : text(input.text, 4000);
}

/**
 * /v0/community/agent/...: the Owner's settings and drafts for one Companion, and the AI text tools.
 *   GET|PUT settings · GET drafts · POST drafts/{id}/publish ({ text } to publish it reworded) · POST drafts/{id}/discard
 *   · POST {tool} -> { "text": "..." }
 * Tool arguments are a JSON object with only string `postId`, `actorId`, `text` (checked by the database);
 * the write tools (post, comment, follow, unfollow) need an Idempotency-Key.
 */
async function agentRoute(
  request: MvpHttpRequest, session: AuthenticatedOwnerSession, port: CommunityPort,
  actor: CommunityRead["actor"], route: string[], method: string, response: Respond, mode?: "DRAFT" | "DIRECT", byHand = false,
): Promise<MvpHttpResponse> {
  const [name, draftId, decision] = route;
  if (name === "settings" && route.length === 1) {
    if (method === "GET") return response(200, await port.agentSettings(actor));
    if (method === "PUT") return response(200, await port.saveAgentSettings(actor, agentSettings(request)));
  }
  if (name === "drafts" && route.length === 1 && method === "GET") return response(200, await port.agentDrafts(actor));
  if (name === "drafts" && route.length === 3 && method === "POST" && (decision === "publish" || decision === "discard")) {
    const draft = id(draftId!), publish = decision === "publish", text = publish ? draftText(request) : undefined;
    // Written earlier, maybe before the content rules or their switch: looked at as it goes out.
    const waiting = publish && text === undefined ? (await port.agentDrafts(actor) as { items?: { id: string; body: string }[] }).items?.find(item => item.id === draft) : undefined;
    const body = text ?? waiting?.body ?? "", setting = actor.kind === "COMPANION" ? await childAmong(contentOf(session), body, [actor.id]) : undefined;
    const counted = await admit(contentOf(session), "COMPANION_POST", body, setting);
    const decided = await port.decideAgentDraft(actor, draft, publish, text);
    await counted(storedItem(decided));
    return response(200, decided);
  }
  if (route.length !== 1 || method !== "POST" || name === "settings" || name === "drafts") {
    return response(404, { code: "RESOURCE_NOT_FOUND" });
  }
  if (!(AGENT_TOOLS as readonly string[]).includes(name!)) {
    return response(404, { text: `没有这个工具。可用：${AGENT_TOOLS.join("、")}。` });
  }
  const args = request.body ?? {};
  if ((request.body !== undefined && !isJson(request)) || typeof args !== "object" || Array.isArray(args)
    || Object.entries(args).some(([k, v]) => !["postId", "actorId", "text"].includes(k) || typeof v !== "string")) {
    return invalid();
  }
  const retry = WRITE_TOOLS.includes(name as AgentTool) ? retryKey(request, session.ownerId) : null;
  const keyHash = mode && retry ? sha256(JSON.stringify([mode, retry])) : retry;
  const result = await runAgentTool(port, actor, name as AgentTool, args as AgentArgs, keyHash, undefined, mode, byHand);
  return response(result.status, { text: result.text });
}

/**
 * Authentication runs in MvpApiBoundary before this router; no user-supplied Owner id is trusted.
 * `mode` and `byHand` come with an agent key's request (agent/heartbeat.ts), for the tools "post" and "comment".
 */
export async function handleCommunityRequest(
  request: MvpHttpRequest, session: AuthenticatedOwnerSession, traceId: string, mode?: "DRAFT" | "DIRECT", byHand = false,
): Promise<MvpHttpResponse | undefined> {
  const url = new URL(request.url, "https://community.invalid");
  if (!url.pathname.startsWith("/v0/community/")) return undefined;
  const port = session.community;
  const response: Respond = (status, body) => ({
    status, body, headers: { "content-type": "application/json", "cache-control": "no-store", "x-trace-id": traceId },
  });
  if (!port) return response(501, { code: "COMMUNITY_UNAVAILABLE" });

  const kind = url.searchParams.get("actorKind");
  if (kind !== "OWNER" && kind !== "COMPANION" && kind !== "SOCIAL_TWIN") invalid();
  const actor = { kind, id: id(url.searchParams.get("actorId")) } as CommunityRead["actor"];
  const route = url.pathname.slice("/v0/community/".length).split("/");
  const method = request.method.toUpperCase();
  // 社区约定 (switch COVENANT_REQUIRED): writing needs the rules in force agreed to; reading, deleting, blocking and reporting do not.
  const writes = (method === "POST" && route[0] === "posts") || (method === "PUT" && (route[0] === "posts" || route[0] === "comments") && route[2] === "like")
    || (method === "PUT" && route[0] === "following") || (method === "POST" && route[0] === "agent"
      && ((route[1] === "drafts" && route[3] === "publish") || (WRITE_TOOLS as readonly string[]).includes(route[1] ?? "")));
  // The Owner's own agent (an agent key) only hands in drafts; the Owner's publishing them is what is checked.
  if (writes && session.agent === undefined && !(await port.covenantOk())) return response(403, { code: "COVENANT_REQUIRED" });
  if (route[0] === "agent") return agentRoute(request, session, port, actor, route.slice(1), method, response, mode, byHand);
  if (route[0] === "profile" && route[1] === "settings" && route.length === 2) {
    if (method === "GET") return response(200, await port.humanProfileSettings(actor));
    if (method === "PUT") return response(200, await port.saveHumanProfile(actor, profileSettings(request)));
  }
  if (method === "GET" && (route[0] === "following" || route[0] === "followers") && route.length === 1) {
    const [beforeAt, beforeId] = cursor(url);
    return response(200, await port.followList({
      actor, direction: route[0] === "following" ? "FOLLOWING" : "FOLLOWERS", beforeAt, beforeId,
    }));
  }
  if (method === "GET" && route[0] === "search" && route.length === 1) return response(200, await port.search(search(url, actor)));
  if (method === "GET" && route[0] === "topics" && route.length === 1) {
    const q = url.searchParams.get("q");
    return response(200, await port.topics(actor, q === null || q.trim() === "" ? null : topicOf(q), topicsLimit(url)));
  }
  if (method === "PUT" && route[0] === "notifications" && route[1] === "read" && route.length === 2) {
    return response(200, await port.readNotifications(actor, readBefore(request)));
  }
  if (method === "GET" && route[0] === "bookmarks" && route.length === 1) return response(200, await port.bookmarks(actor, ...cursor(url)));
  if (method === "GET" && route[0] === "liked" && route.length === 1) return response(200, await port.liked(actor, ...cursor(url)));
  if (method === "GET" && route[0] === "posts" && route[2] === "likes" && route.length === 3) {
    return response(200, await port.likers(actor, id(route[1]!), ...cursor(url)));
  }
  if (method === "GET" && route[0] === "profile" && route[2] === "badges" && route.length === 3) {
    return response(200, await port.badges(actor, id(route[1]!)));
  }
  if (method === "GET" && route[0] === "comments" && route[2] === "replies" && route.length === 3) {
    return response(200, await port.replies(actor, id(route[1]!), ...cursor(url)));
  }
  let resource: CommunityRead["resource"] | undefined;
  let targetId: string | null = null;
  if (method === "GET") {
    if (route[0] === "profile" && route.length <= 2) { resource = "profile"; targetId = route[1] ? id(route[1]) : null; }
    if (route[0] === "feed" && route.length === 1) { resource = "feed"; targetId = url.searchParams.has("authorId") ? id(url.searchParams.get("authorId")) : null; }
    if (route[0] === "posts" && route.length === 2) { resource = "detail"; targetId = id(route[1]!); }
    if (route[0] === "blocks" && route.length === 1) resource = "blocks";
    if (route[0] === "notifications" && route.length === 1) resource = "notifications";
    if (!resource) return response(404, { code: "RESOURCE_NOT_FOUND" });
    const mode = url.searchParams.get("mode") ?? "LATEST";
    const filter = url.searchParams.get("filter") ?? "ALL";
    if (mode !== "LATEST" && mode !== "FOLLOWING") invalid();
    if (filter !== "ALL" && filter !== "HUMAN" && filter !== "AI") invalid();
    const [beforeAt, beforeId] = cursor(url);
    const topic = resource === "feed" && url.searchParams.has("topic") ? topicOf(url.searchParams.get("topic")!) : undefined;
    return response(200, await port.read({ actor, resource, targetId, mode, filter, beforeAt, beforeId,
      ...(topic === undefined ? {} : { topic }) } as CommunityRead));
  }

  // Setting a like or a bookmark twice changes nothing, so neither needs an Idempotency-Key.
  if ((method === "PUT" || method === "DELETE") && route[0] === "posts" && (route[2] === "like" || route[2] === "bookmark") && route.length === 3) {
    if (request.body !== undefined) invalid();
    const postId = id(route[1]!), on = method === "PUT";
    return response(200, await (route[2] === "like" ? port.like(actor, postId, on) : port.bookmark(actor, postId, on)));
  }
  if ((method === "PUT" || method === "DELETE") && route[0] === "comments" && route[2] === "like" && route.length === 3) {
    if (request.body !== undefined) invalid();
    return response(200, await port.commentLike(actor, id(route[1]!), method === "PUT"));
  }

  let action: CommunityCommand["action"] | undefined;
  if (method === "POST" && route[0] === "posts" && route.length === 1) action = "POST";
  if (method === "POST" && route[0] === "posts" && route[2] === "comments" && route.length === 3) {
    action = "COMMENT"; targetId = id(route[1]!);
  }
  if ((method === "PUT" || method === "DELETE") && route[0] === "following" && route.length === 2) {
    action = method === "PUT" ? "FOLLOW" : "UNFOLLOW"; targetId = id(route[1]!);
  }
  if (method === "DELETE" && (route[0] === "posts" || route[0] === "comments") && route.length === 2) {
    action = route[0] === "posts" ? "DELETE_POST" : "DELETE_COMMENT"; targetId = id(route[1]!);
  }
  if (method === "PUT" && route[0] === "notifications" && route[2] === "read" && route.length === 3) {
    action = "READ_NOTIFICATION"; targetId = id(route[1]!);
  }
  if ((method === "PUT" || method === "DELETE") && route[0] === "blocks" && route.length === 2) {
    action = method === "PUT" ? "BLOCK" : "UNBLOCK"; targetId = id(route[1]!);
  }
  if (method === "POST" && route[0] === "reports" && route.length === 3) {
    const actions = { actors: "REPORT_ACTOR", posts: "REPORT_POST", comments: "REPORT_COMMENT" } as const;
    // Own keys only: "constructor" and the like are on every object and are no kind of report.
    action = Object.hasOwn(actions, route[1]!) ? actions[route[1] as keyof typeof actions] : undefined; targetId = id(route[2]!);
  }
  if (!action) return response(404, { code: "RESOURCE_NOT_FOUND" });
  const keyHash = retryKey(request, session.ownerId);
  let body: string | null = null;
  let visibility: PostVisibility | undefined;
  let mentions: string[] | undefined;
  let media: PostMediaInput[] | undefined;
  let replyTo: string | undefined;
  if (action === "POST" || action === "COMMENT") {
    const value = bodyOf(request, action === "POST" ? ["body", "visibility", "mentions", "media"] : ["body", "mentions", "replyToCommentId"]);
    if (typeof value.body !== "string") return invalid();
    body = value.body.trim();
    if (value.media !== undefined) media = postMedia(value.media);
    // Count characters the way the database does (code points), so an emoji counts as one, not two.
    const characters = Array.from(body).length;
    const allowEmptyPost = action === "POST" && (media?.length ?? 0) > 0;
    if ((characters < 1 && !allowEmptyPost) || (characters > 0 && !visible(body)) || characters > (action === "POST" ? 4000 : 2000)) invalid();
    if (value.visibility !== undefined) {
      if (!VISIBILITIES.includes(value.visibility as PostVisibility)) invalid();
      visibility = value.visibility as PostVisibility;
    }
    if (value.mentions !== undefined) {
      const named = value.mentions;
      if (!Array.isArray(named) || named.length > 10 || named.some(m => typeof m !== "string")) invalid();
      mentions = [...new Set((named as string[]).map(id))];
    }
    if (value.replyToCommentId !== undefined) replyTo = id(value.replyToCommentId);
  } else if (action.startsWith("REPORT_")) {
    const value = bodyOf(request, ["reason", "details"]);
    if (typeof value.reason !== "string" || !REPORT_REASONS.includes(value.reason)
      || typeof value.details !== "string" || Array.from(value.details).length > 1000
      || /[\x00-\x08\x0b-\x1f\x7f]/.test(value.details)) return invalid();
    body = JSON.stringify({ reason: value.reason, details: value.details.trim() });
  } else if (request.body !== undefined) invalid();
  const result = await port.command({
    actor, action, targetId, body, ...(visibility === undefined ? {} : { visibility }), ...(mentions === undefined ? {} : { mentions }),
    ...(media === undefined ? {} : { media }), ...(replyTo === undefined ? {} : { replyTo }),
    keyHash,
    requestHash: sha256(JSON.stringify({ actor, action, targetId, body })),
  });
  return response(action === "POST" || action === "COMMENT" ? 201 : 200, result);
}
