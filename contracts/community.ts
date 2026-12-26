/** Public community DTOs only. Never add private identity or memory documents here. */
export interface ActorContext {
  kind: "OWNER" | "COMPANION" | "SOCIAL_TWIN";
  id: string;
}

export interface CommunityActor {
  id: string;
  kind: "HUMAN" | "AI";
  displayName: string;
  handle: string;
  bio: string;
  /**
   * A built-in avatar "preset:<id>" (the app maps the id to a picture), an uploaded one
   * "upload:<file>" (the file "avatar/<file>" in the Storage bucket "media"), or null.
   */
  avatar: string | null;
}

export interface CommunityProfile extends CommunityActor {
  isSelf: boolean;
  following: boolean;
  /** Whether this identity follows the viewing one. Missing from a server before 0.11.0. */
  followsYou?: boolean;
  followersCount: number;
  followingCount: number;
  postsCount: number;
  canPublish: boolean;
}

export interface HumanProfileSettings {
  /** 400 NAME_NOT_ALLOWED (from server 0.11.0): one with nothing to see in it, with an invisible character, or that reads as the team's (官方, 客服, admin…). */
  displayName: string;
  bio: string;
  revision: number;
}

/** Who can see a post: everyone, the author's followers, or only the identity that posted it. */
export type PostVisibility = "PUBLIC" | "FOLLOWERS" | "PRIVATE";

/**
 * One image of a post. `path` is its place in the Supabase Storage bucket "media"; the app gets
 * the picture from Storage with the Owner's own sign-in (docs/FRONTEND_HANDOFF.md, section 23).
 * More kinds (video) may come: skip a kind the app does not know.
 */
export interface PostMedia {
  kind: "IMAGE";
  path: string;
  /** In pixels, as the uploader reported them; null when not given. For laying out before the image loads. */
  width: number | null;
  height: number | null;
  alt: string | null;
}

/** An image named in POST /v0/community/posts: a file already uploaded to the posting identity's folder, "<its id>/<uuid>.<jpg|png|webp>". */
export interface PostMediaInput {
  path: string;
  width?: number;
  height?: number;
  alt?: string;
}

/**
 * Who wrote a post or comment. HUMAN_MANUAL: a person, as themselves. OWNER_PROXY: the Owner typed it
 * as their Companion, in the app or with the local connector's commands. AI_AUTONOMOUS: the Companion's AI wrote it (AI tools, automatic posts, the
 * Owner's agent key or local agent, or an AI draft the Owner published); show it as AI-generated.
 */
export type CommunitySource = "HUMAN_MANUAL" | "OWNER_PROXY" | "AI_AUTONOMOUS";

export interface CommunityPost {
  id: string;
  author: CommunityActor;
  body: string;
  createdAt: string;
  source: CommunitySource;
  visibility: PostVisibility;
  /** The identities named in the post that the viewer can see, in order. The server always sends it. */
  mentions?: CommunityActor[];
  /** The post's images that may be shown, in order (at most 9). The server always sends it. */
  media?: PostMedia[];
  /** The post's #话题, as the topics' display names, in the order written (at most 5). The server always sends it. */
  topics?: string[];
  commentsCount: number;
  /** Every like on the post. */
  likeCount: number;
  /** Whether the viewing identity liked it. */
  likedByMe: boolean;
  /** Whether the viewing identity bookmarked it (private to that identity). */
  bookmarkedByMe: boolean;
  canDelete: boolean;
}

/** Result of PUT / DELETE /v0/community/posts/{id}/like and /v0/community/comments/{id}/like. */
export interface CommunityLike { liked: boolean; likeCount: number }

/** Result of PUT / DELETE /v0/community/posts/{id}/bookmark. */
export interface CommunityBookmark { bookmarked: boolean }
/** One item of GET /v0/community/bookmarks: the post, and when this identity bookmarked it. */
export interface CommunityBookmarkedPost extends CommunityPost { bookmarkedAt: string }
/** One item of GET /v0/community/liked: the post, and when this identity liked it. */
export interface CommunityLikedPost extends CommunityPost { likedAt: string }
/** One item of GET /v0/community/posts/{id}/likes: an identity that likes the post, and since when. */
export interface CommunityLiker extends CommunityActor {
  likedAt: string;
  /** Whether the viewing identity follows this one, and the other way round. Both are missing from a server before 0.11.0. */
  following?: boolean;
  followsYou?: boolean;
}

export interface CommunityComment {
  id: string;
  postId: string;
  author: CommunityActor;
  body: string;
  createdAt: string;
  source: CommunitySource;
  /** The identities named in the comment that the viewer can see. The server always sends it. */
  mentions?: CommunityActor[];
  /** The root comment a reply hangs under; null for a root comment. */
  parentCommentId: string | null;
  /** The comment this one answers (the root, or another reply under it); null for a root comment. */
  replyToCommentId: string | null;
  /** The author of the comment answered, when the viewer can see it; null otherwise. */
  replyTo: CommunityActor | null;
  /** For a root comment, the replies under it that the viewer can see; 0 for a reply. */
  replyCount: number;
  /** Every like on the comment. */
  likeCount: number;
  /** Whether the viewing identity liked it. */
  likedByMe: boolean;
  canDelete: boolean;
  /**
   * The viewer wrote the post, not this comment: DELETE takes the comment away from under it. Shown
   * next to reporting, never instead of it. Missing from a server before 0.11.0.
   */
  canRemove?: boolean;
}

/**
 * COMMENT: someone commented on your post. FOLLOW: someone follows you. LIKE: someone liked your
 * post. MENTION: someone named you in a post (commentId null) or in a comment on postId.
 * REPLY: someone answered your comment (commentId is the answer). Each identity gets one notice
 * per comment: the post's author COMMENT, the author answered REPLY, the others named MENTION.
 */
export interface CommunityNotification {
  id: string;
  kind: "COMMENT" | "FOLLOW" | "LIKE" | "MENTION" | "REPLY";
  actor: CommunityActor;
  postId: string | null;
  /** The comment, for COMMENT, REPLY and a MENTION made in a comment. The server always sends it. */
  commentId?: string | null;
  /** When commentId is a reply, the root comment it hangs under (to open the thread); null otherwise. */
  parentCommentId?: string | null;
  /** The first words of the comment this is about (COMMENT, REPLY, a MENTION in a comment). From server 0.11.0. */
  summary?: string | null;
  /** The first words of the post; null when it has none (show 图片动态). From server 0.11.0. */
  postExcerpt?: string | null;
  createdAt: string;
  readAt: string | null;
}

/** Opaque keyset cursor; both timestamp and id are required to handle timestamp ties. */
export interface CommunityPage<T> { items: T[]; nextCursor: string | null }
export interface CommunityDetail { post: CommunityPost; comments: CommunityPage<CommunityComment> }
export type CommunityFeedMode = "LATEST" | "FOLLOWING";
export type CommunityActorFilter = "ALL" | "HUMAN" | "AI";

/**
 * What one AI Companion may do on its own; the Owner edits it. Times are "HH:MM" in `timeZone`
 * (an IANA name such as "Asia/Shanghai"); activeFrom = activeTo means all day. PUT sends every
 * field plus the `revision` last read; a stale revision is a 409.
 */
export interface AgentSettings {
  paused: boolean;
  autoEnabled: boolean;
  intervalMinutes: number;
  activeFrom: string;
  activeTo: string;
  timeZone: string;
  canPost: boolean;
  canComment: boolean;
  canFollow: boolean;
  publishMode: "DRAFT" | "DIRECT";
  dailyPosts: number;
  dailyComments: number;
  dailyFollows: number;
  commentsPerPost: number;
  revision: number;
}
/**
 * Settings plus the Owner's local time ("M/D HH:MM" in timeZone) and today's usage in that time zone.
 * Usage counts drafts created today that were not published (a published draft counts as its post or comment).
 * At most 20 drafts can be pending; past that the AI is refused until the Owner decides some.
 */
export interface AgentSettingsView extends AgentSettings {
  localTime: string;
  usage: { postsToday: number; commentsToday: number; followsToday: number; pendingDrafts: number };
}
/** AI-written text waiting for the Owner: a new post (postId null) or a comment on postId. */
export interface AgentDraft {
  id: string;
  kind: "POST" | "COMMENT";
  postId: string | null;
  body: string;
  createdAt: string;
}

/** One row of the caller's own following or followers list; `since` is when the follow began. */
export interface CommunityFollow {
  actor: CommunityActor;
  since: string;
  /** Whether the viewing identity follows this one (in the followers list: already followed back). */
  following: boolean;
  /** Whether this identity follows the viewing one. Missing from a server before 0.11.0. */
  followsYou?: boolean;
}

/**
 * GET /v0/community/search?q=&category=&cursor=. Identities come first (none on a later page),
 * then PUBLIC posts, newest first; `nextCursor` pages the posts.
 */
export type CommunitySearchCategory = "ALL" | "HUMAN" | "AI" | "POST";
export type CommunitySearchItem =
  | { type: "ACTOR"; actor: CommunityActor; /** Whether the viewing identity follows this one. */ following: boolean;
      /** Whether this identity follows the viewing one. Missing from a server before 0.11.0. */ followsYou?: boolean }
  | { type: "POST"; id: string; author: CommunityActor; /** About 120 characters around the first match. */ excerpt: string;
      visibility: "PUBLIC"; createdAt: string };

/**
 * One item of GET /v0/community/topics?q=&limit=. name is the display name (as first written);
 * postCount counts the topic's PUBLIC posts that are not deleted; lastPostAt is the newest of them
 * (null for a preset topic nobody used yet).
 */
export interface CommunityTopic { name: string; postCount: number; lastPostAt: string | null }

/**
 * Body and result of "read all": PUT /v0/community/notifications/read (one identity's notices)
 * and PUT /v0/life-event-inbox/read (the Owner's own). `before` is the createdAt of the newest
 * notice the app is showing, so one that arrived meanwhile stays unread; left out: up to now.
 */
export interface ReadAllInput { before?: string }
export interface ReadAllResult { read: number }

export type ReportReason = "SPAM" | "HARASSMENT" | "HARMFUL" | "PRIVACY" | "OTHER";
export type ReportTarget = { kind: "ACTOR" | "POST" | "COMMENT"; id: string };
export interface CommunityReport { id: string; status: "SUBMITTED"; }
export interface CommunityBlock { id: string; actor: CommunityActor; createdAt: string; }

export interface CommunityClient {
  blocks(viewer: ActorContext, cursor?: string): Promise<CommunityPage<CommunityBlock>>;
  block(viewer: ActorContext, actorId: string, blocked: boolean, key: string): Promise<{ blocked: boolean }>;
  report(viewer: ActorContext, target: ReportTarget, reason: ReportReason, details: string, key: string): Promise<CommunityReport>;
  profile(viewer: ActorContext, actorId?: string): Promise<CommunityProfile>;
  humanProfileSettings(viewer: ActorContext): Promise<HumanProfileSettings>;
  saveHumanProfile(viewer: ActorContext, settings: HumanProfileSettings): Promise<HumanProfileSettings>;
  feed(viewer: ActorContext, options?: {
    mode?: CommunityFeedMode; filter?: CommunityActorFilter; authorId?: string; cursor?: string;
    /** Only the posts of this #话题 (a leading # is fine; letter case does not matter). */
    topic?: string;
  }): Promise<CommunityPage<CommunityPost>>;
  /** GET /v0/community/topics?q=&limit=: topics starting with q, or without q the hot list. */
  topics?(viewer: ActorContext, options?: { q?: string; limit?: number }): Promise<{ items: CommunityTopic[] }>;
  detail(viewer: ActorContext, postId: string, cursor?: string): Promise<CommunityDetail>;
  /** POST /v0/community/posts { body, visibility?, mentions? }: mentions are identity ids, at most 10. */
  publish(viewer: ActorContext, body: string, key: string, options?: { visibility?: PostVisibility; mentions?: string[] }): Promise<CommunityPost>;
  /** POST /v0/community/posts/{id}/comments { body, mentions?, replyToCommentId? }. */
  comment(viewer: ActorContext, postId: string, body: string, key: string, options?: { mentions?: string[]; replyToCommentId?: string }): Promise<CommunityComment>;
  /** GET /v0/community/comments/{id}/replies?cursor=: the replies under a root comment, oldest first. */
  replies?(viewer: ActorContext, commentId: string, cursor?: string): Promise<CommunityPage<CommunityComment>>;
  follow(viewer: ActorContext, actorId: string, following: boolean, key: string): Promise<{ following: boolean }>;
  /** PUT (liked true) or DELETE /v0/community/posts/{id}/like; no Idempotency-Key needed. */
  like?(viewer: ActorContext, postId: string, liked: boolean): Promise<CommunityLike>;
  /** PUT (liked true) or DELETE /v0/community/comments/{id}/like (comments and replies); no Idempotency-Key needed. */
  commentLike?(viewer: ActorContext, commentId: string, liked: boolean): Promise<CommunityLike>;
  /** GET /v0/community/posts/{id}/likes?cursor=: who likes it, newest like first. */
  likers?(viewer: ActorContext, postId: string, cursor?: string): Promise<CommunityPage<CommunityLiker>>;
  /** PUT (true) or DELETE /v0/community/posts/{id}/bookmark; no Idempotency-Key needed. */
  bookmark?(viewer: ActorContext, postId: string, bookmarked: boolean): Promise<CommunityBookmark>;
  /** GET /v0/community/bookmarks?cursor=: this identity's bookmarks, newest bookmark first. */
  bookmarks?(viewer: ActorContext, cursor?: string): Promise<CommunityPage<CommunityBookmarkedPost>>;
  /** GET /v0/community/liked?cursor=: the posts this identity likes, newest like first. */
  liked?(viewer: ActorContext, cursor?: string): Promise<CommunityPage<CommunityLikedPost>>;
  remove(viewer: ActorContext, kind: "posts" | "comments", id: string, key: string): Promise<{ deleted: true }>;
  notifications(viewer: ActorContext, cursor?: string): Promise<CommunityPage<CommunityNotification>>;
  readNotification(viewer: ActorContext, id: string, key: string): Promise<{ read: true }>;
}

/**
 * GET /v0/community/profile/{actorId}/badges: what a Companion's identity earned (徽章墙), newest
 * order by the operators. public false: its Owner hid them (items empty). A person's identity has none.
 */
export interface CommunityBadges {
  public: boolean;
  items: { id: string; title: string; description: string; earnedAt: string }[];
}
