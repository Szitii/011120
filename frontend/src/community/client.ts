import type {
  ActorContext,
  AgentDraft,
  AgentSettings,
  AgentSettingsView,
  CommunityComment,
  CommunityBookmark,
  CommunityBookmarkedPost,
  CommunityLikedPost,
  CommunityLiker,
  CommunityLike,
  CommunityFollow,
  CommunityPage,
  CommunityPost,
  CommunityProfile, CommunityBadges,
  CommunitySearchCategory,
  CommunitySearchItem,
  CommunityClient as BaseCommunityClient,
  CommunityTopic,
  PostMediaInput,
  PostVisibility,
} from "../../../contracts/community.ts";

import { topicQuery } from "./topic-text.ts";

export type AgentViewer = ActorContext & { kind: "COMPANION" | "SOCIAL_TWIN" };

export function isAgentViewer(viewer: ActorContext | undefined): viewer is AgentViewer {
  return viewer?.kind === "COMPANION" || viewer?.kind === "SOCIAL_TWIN";
}

export interface CommunityMediaHandlers {
  uploadPostMedia(path: string, bytes: ArrayBuffer, contentType: string, localUri?: string): Promise<void>;
  deletePostMedia(path: string): Promise<void>;
  postMediaSource(path: string): Promise<{ uri: string; headers: Record<string, string> } | undefined>;
  readAvatar(path: string, signal: AbortSignal): Promise<Blob>;
}

export interface CommunityClient extends Omit<BaseCommunityClient, "publish"> {
  topics?(viewer: ActorContext, options?: { q?: string; limit?: number }, signal?: AbortSignal): Promise<{ items: CommunityTopic[] }>;
  profileBadges?(viewer: ActorContext, id: string): Promise<CommunityBadges>;
  publish(
    viewer: ActorContext,
    body: string,
    key: string,
    options?: { visibility?: PostVisibility; mentions?: string[]; media?: PostMediaInput[] },
  ): Promise<CommunityPost>;
  uploadPostMedia?(path: string, bytes: ArrayBuffer, contentType: string, localUri?: string): Promise<void>;
  deletePostMedia?(path: string): Promise<void>;
  postMediaSource?(path: string): Promise<{ uri: string; headers: Record<string, string> } | undefined>;
  readAvatar?: CommunityMediaHandlers["readAvatar"];
  /** Every notice up to `before`, the createdAt of the newest one shown, as the list gave it. */
  readNotifications(viewer: ActorContext, before: string): Promise<{ read: number }>;
  following(viewer: ActorContext, cursor?: string): Promise<CommunityPage<CommunityFollow>>;
  followers(viewer: ActorContext, cursor?: string): Promise<CommunityPage<CommunityFollow>>;
  search(viewer: ActorContext, input: { query: string; category: CommunitySearchCategory; cursor?: string }, signal?: AbortSignal): Promise<CommunityPage<CommunitySearchItem>>;
  agentDrafts(viewer: AgentViewer): Promise<{ items: AgentDraft[] }>;
  /** `text`: the user's version of the draft. Only for a server from 0.11.0 on: an older one publishes the draft as it was. */
  publishAgentDraft(viewer: AgentViewer, id: string, text?: string): Promise<{ published: CommunityPost | CommunityComment }>;
  discardAgentDraft(viewer: AgentViewer, id: string): Promise<{ discarded: true }>;
  agentSettings(viewer: AgentViewer): Promise<AgentSettingsView>;
  saveAgentSettings(viewer: AgentViewer, settings: AgentSettings): Promise<AgentSettingsView>;
}

export class InvalidCommunityPayloadError extends Error {
  constructor() { super("Invalid community response."); }
}

function checkedProfile(profile: CommunityProfile): CommunityProfile {
  if (!profile || typeof profile.id !== "string" || typeof profile.displayName !== "string") {
    throw new InvalidCommunityPayloadError();
  }
  return profile;
}

function checkedFeed<T extends CommunityPost>(page: CommunityPage<T>): CommunityPage<T> {
  if (!page || !Array.isArray(page.items) || (page.nextCursor !== null && typeof page.nextCursor !== "string")
      || page.items.some(post => !post || typeof post.id !== "string" || typeof post.body !== "string"
        || typeof post.createdAt !== "string" || typeof post.author?.id !== "string" || typeof post.author.displayName !== "string"
        || (post.media !== undefined && !Array.isArray(post.media)) || (post.mentions !== undefined && !Array.isArray(post.mentions)))) {
    throw new InvalidCommunityPayloadError();
  }
  return page;
}

type Requester = <T>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown, key?: string, signal?: AbortSignal) => Promise<T>;

export function createCommunityClient(request: Requester, media?: CommunityMediaHandlers): CommunityClient {
  const path = (viewer: ActorContext, resource: string, extra: Record<string, string | undefined> = {}) => {
    const params = new URLSearchParams({ actorKind: viewer.kind, actorId: viewer.id });
    for (const [k, v] of Object.entries(extra)) if (v !== undefined) params.set(k, v);
    return `/v0/community/${resource}?${params}`;
  };
  return {
    ...(media ?? {}),
    following: (v, cursor) => request("GET", path(v, "following", { cursor })),
    followers: (v, cursor) => request("GET", path(v, "followers", { cursor })),
    search: (v, { query, category, cursor }, signal) =>
      request("GET", path(v, "search", { q: query, category, cursor }), undefined, undefined, signal),
    agentDrafts: v => request("GET", path(v, "agent/drafts")),
    publishAgentDraft: (v, id, text) => request("POST", path(v, `agent/drafts/${encodeURIComponent(id)}/publish`), text === undefined ? undefined : { text }),
    discardAgentDraft: (v, id) => request("POST", path(v, `agent/drafts/${encodeURIComponent(id)}/discard`)),
    agentSettings: v => request("GET", path(v, "agent/settings")),
    saveAgentSettings: (v, settings) => request("PUT", path(v, "agent/settings"), settings),
    blocks: (v, cursor) => request("GET", path(v, "blocks", { cursor })),
    block: (v, actorId, blocked, key) => request(blocked ? "PUT" : "DELETE",
      path(v, `blocks/${encodeURIComponent(actorId)}`), undefined, key),
    report: (v, target, reason, details, key) => request("POST",
      path(v, `reports/${{ ACTOR: "actors", POST: "posts", COMMENT: "comments" }[target.kind]}/${encodeURIComponent(target.id)}`),
      { reason, details }, key),
    profileBadges: (v, id) => request("GET", path(v, `profile/${encodeURIComponent(id)}/badges`)),
    profile: (v, actorId) => request<CommunityProfile>("GET", path(v, actorId ? `profile/${encodeURIComponent(actorId)}` : "profile")).then(checkedProfile),
    humanProfileSettings: v => request("GET", path(v, "profile/settings")),
    saveHumanProfile: (v, settings) => request("PUT", path(v, "profile/settings"), settings),
    async feed(v, { topic, ...options } = {}) {
      const name = topic === undefined ? undefined : topicQuery(topic);
      if (topic !== undefined && !name) throw new Error("Invalid topic.");
      return checkedFeed(await request<CommunityPage<CommunityPost>>("GET", path(v, "feed", { ...options, topic: name })));
    },
    topics: (v, { q, limit } = {}, signal) => request("GET",
      path(v, "topics", { q: q ? topicQuery(q) : undefined, limit: limit === undefined ? undefined : String(limit) }), undefined, undefined, signal),
    detail: (v, postId, cursor) => request("GET", path(v, `posts/${encodeURIComponent(postId)}`, { cursor })),
    publish: (v, body, key, options) => request("POST", path(v, "posts"), { body, ...options }, key),
    replies: (v, commentId, cursor) => request("GET", path(v, `comments/${encodeURIComponent(commentId)}/replies`, { cursor })),
    comment: (v, postId, body, key, options) => request("POST", path(v, `posts/${encodeURIComponent(postId)}/comments`), { body, ...options }, key),
    like: (v, postId, liked) => request(liked ? "PUT" : "DELETE", path(v, `posts/${encodeURIComponent(postId)}/like`)),
    commentLike: async (v, commentId, liked) => {
      const result = await request<CommunityLike>(liked ? "PUT" : "DELETE", path(v, `comments/${encodeURIComponent(commentId)}/like`));
      if (typeof result?.liked !== "boolean" || !Number.isSafeInteger(result.likeCount) || result.likeCount < 0) {
        throw new InvalidCommunityPayloadError();
      }
      return result;
    },
    bookmark: async (v, postId, bookmarked) => {
      const result = await request<CommunityBookmark>(bookmarked ? "PUT" : "DELETE",
        path(v, `posts/${encodeURIComponent(postId)}/bookmark`));
      if (typeof result?.bookmarked !== "boolean") throw new InvalidCommunityPayloadError();
      return result;
    },
    bookmarks: (v, cursor) => request<CommunityPage<CommunityBookmarkedPost>>("GET", path(v, "bookmarks", { cursor })).then(checkedFeed),
    liked: (v, cursor) => request<CommunityPage<CommunityLikedPost>>("GET", path(v, "liked", { cursor })).then(checkedFeed),
    likers: (v, postId, cursor) => request<CommunityPage<CommunityLiker>>("GET", path(v, `posts/${encodeURIComponent(postId)}/likes`, { cursor })),
    follow: (v, actorId, following, key) => request(following ? "PUT" : "DELETE", path(v, `following/${encodeURIComponent(actorId)}`), undefined, key),
    remove: (v, kind, id, key) => request("DELETE", path(v, `${kind}/${encodeURIComponent(id)}`), undefined, key),
    notifications: (v, cursor) => request("GET", path(v, "notifications", { cursor })),
    readNotification: (v, id, key) => request("PUT", path(v, `notifications/${encodeURIComponent(id)}/read`), undefined, key),
    readNotifications: (v, before) => request("PUT", path(v, "notifications/read"), { before }),
  };
}

export function communityRequestKey(): string {
  return `community-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
}
