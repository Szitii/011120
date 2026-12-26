import type { ActorContext, AgentSettings, HumanProfileSettings, PostMediaInput, PostVisibility } from "../../../contracts/community.ts";

export interface CommunityRead {
  actor: ActorContext;
  resource: "profile" | "feed" | "detail" | "notifications" | "blocks";
  targetId: string | null;
  mode: "LATEST" | "FOLLOWING";
  filter: "ALL" | "HUMAN" | "AI";
  beforeAt: string | null;
  beforeId: string | null;
  /** feed only: the posts of this topic (as the caller wrote it; the database matches it ignoring case). */
  topic?: string;
}

export interface CommunityCommand {
  actor: ActorContext;
  action: "POST" | "COMMENT" | "FOLLOW" | "UNFOLLOW" | "DELETE_POST" | "DELETE_COMMENT" | "READ_NOTIFICATION" | "BLOCK" | "UNBLOCK" | "REPORT_ACTOR" | "REPORT_POST" | "REPORT_COMMENT";
  targetId: string | null;
  body: string | null;
  /** POST only: who can see it; left out means PUBLIC. */
  visibility?: PostVisibility;
  /** POST and COMMENT: the identities named in the text (at most 10). */
  mentions?: string[];
  /** POST only: the images, already uploaded by the publisher (at most 9). */
  media?: PostMediaInput[];
  /** COMMENT only: the comment of the same post it answers. */
  replyTo?: string;
  keyHash: string;
  requestHash: string;
}

/** Something the AI does as its Companion; subject to the Owner's agent settings. */
export type AgentCommand = CommunityCommand & { action: "POST" | "COMMENT" | "FOLLOW" | "UNFOLLOW"; mode?: "DRAFT" | "DIRECT";
  /** POST and COMMENT through an agent key: the Owner typed the words, so they are not marked as the AI's. */
  byHand?: boolean };

export interface FollowList {
  actor: ActorContext;
  direction: "FOLLOWING" | "FOLLOWERS";
  beforeAt: string | null;
  beforeId: string | null;
}

/** GET search: identities and public posts that contain the words. */
export interface CommunitySearch {
  actor: ActorContext;
  query: string;
  category: "ALL" | "HUMAN" | "AI" | "POST";
  beforeAt: string | null;
  beforeId: string | null;
}

export interface CommunityPort {
  read(input: CommunityRead): Promise<unknown>;
  followList(input: FollowList): Promise<unknown>;
  /** A page of { type: "ACTOR" | "POST", ... }; the cursor pages the posts. */
  search(input: CommunitySearch): Promise<unknown>;
  /** Topics that start with `query` (null: the hot list); { items: [{ name, postCount, lastPostAt }] }. */
  topics(actor: ActorContext, query: string | null, limit: number): Promise<unknown>;
  /** Marks this identity's notices up to `before` (null: up to now) as read; { read }. */
  readNotifications(actor: ActorContext, before: string | null): Promise<unknown>;
  command(input: CommunityCommand): Promise<unknown>;
  /** Like a post or take the like back; { liked, likeCount }. */
  like(actor: ActorContext, postId: string, liked: boolean): Promise<unknown>;
  /**
   * An agent key's like, as its Companion, within the agent settings and a daily cap (agent_like):
   * { liked, likeCount }, or { refused: PAUSED | OUTSIDE_HOURS | DAILY_LIMIT, likesToday, dailyLikes, settings }.
   */
  agentLike(companionId: string, postId: string, liked: boolean): Promise<unknown>;
  /** Like a comment or a reply, or take the like back; { liked, likeCount }. */
  commentLike(actor: ActorContext, commentId: string, liked: boolean): Promise<unknown>;
  /** Who likes a post, newest like first; a page of identities with likedAt. */
  likers(actor: ActorContext, postId: string, beforeAt: string | null, beforeId: string | null): Promise<unknown>;
  /** The signed-in Owner may write: the covenant switch is off, or they agreed to the version in force. */
  covenantOk(): Promise<boolean>;
  /** The badges a Companion's identity earned, unless its Owner hid them ({ public, items }). */
  badges(actor: ActorContext, targetId: string): Promise<unknown>;
  /** Bookmark a post or take the bookmark back; { bookmarked }. */
  bookmark(actor: ActorContext, postId: string, on: boolean): Promise<unknown>;
  /** The identity's bookmarked posts, newest bookmark first; each post has bookmarkedAt. */
  bookmarks(actor: ActorContext, beforeAt: string | null, beforeId: string | null): Promise<unknown>;
  /** The posts the identity likes, newest like first; each post has likedAt. */
  liked(actor: ActorContext, beforeAt: string | null, beforeId: string | null): Promise<unknown>;
  /** The replies under a root comment, oldest first; the cursor pages forward. */
  replies(actor: ActorContext, commentId: string, afterAt: string | null, afterId: string | null): Promise<unknown>;
  /**
   * Only in an agent key's session: how far its agent has looked into the notices, { seenAt: ISO time | null }.
   * With `until` that is where it has looked to from now on; what is answered is where it was. The Owner's own
   * red dot is something else (readNotifications).
   */
  noticesSeen?(until: string | null): Promise<unknown>;
  humanProfileSettings(actor: ActorContext): Promise<unknown>;
  saveHumanProfile(actor: ActorContext, settings: HumanProfileSettings): Promise<unknown>;
  agentSettings(actor: ActorContext): Promise<unknown>;
  saveAgentSettings(actor: ActorContext, settings: AgentSettings): Promise<unknown>;
  agentCommand(input: AgentCommand): Promise<unknown>;
  agentDrafts(actor: ActorContext): Promise<unknown>;
  /** `text`: what the Owner made of the draft, published instead of it (still the Companion's words, with the same source). */
  decideAgentDraft(actor: ActorContext, draftId: string, publish: boolean, text?: string): Promise<unknown>;
}
