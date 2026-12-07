import type { ActorContext, CommunityPost } from "../../../contracts/community.ts";

export type PostReactionSnapshot = {
  likedByMe: boolean;
  likeCount: number;
  bookmarkedByMe: boolean;
};

type Listener = (viewerKey: string, postId: string, state: PostReactionSnapshot) => void;
type PrependListener = (viewerKey: string, post: CommunityPost) => void;

const reactionStore = new Map<string, PostReactionSnapshot>();
const listeners = new Set<Listener>();
const prependedFeedStore = new Map<string, CommunityPost[]>();
const prependListeners = new Set<PrependListener>();
const postSnapshotStore = new Map<string, CommunityPost>();

function makeViewerKey(viewer: Pick<ActorContext, "kind" | "id">): string {
  return `${viewer.kind}:${viewer.id}`;
}

function makeEntryKey(viewer: Pick<ActorContext, "kind" | "id">, postId: string): string {
  return `${makeViewerKey(viewer)}:${postId}`;
}

export function applyPostReactionOverlay<T extends CommunityPost>(
  viewer: Pick<ActorContext, "kind" | "id">,
  post: T,
): T {
  const cached = reactionStore.get(makeEntryKey(viewer, post.id));
  if (!cached) return post;
  if (
    cached.likedByMe === post.likedByMe
    && cached.likeCount === post.likeCount
    && cached.bookmarkedByMe === post.bookmarkedByMe
  ) {
    return post;
  }
  return {
    ...post,
    likedByMe: cached.likedByMe,
    likeCount: cached.likeCount,
    bookmarkedByMe: cached.bookmarkedByMe,
  };
}

export function setPostReaction(
  viewer: Pick<ActorContext, "kind" | "id">,
  postId: string,
  state: PostReactionSnapshot,
): void {
  reactionStore.set(makeEntryKey(viewer, postId), state);
  const viewerKey = makeViewerKey(viewer);
  for (const listener of listeners) {
    listener(viewerKey, postId, state);
  }
}

export function subscribePostReactions(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function prependFeedPost(
  viewer: Pick<ActorContext, "kind" | "id">,
  post: CommunityPost,
): void {
  const viewerKey = makeViewerKey(viewer);
  postSnapshotStore.set(makeEntryKey(viewer, post.id), post);
  const existing = prependedFeedStore.get(viewerKey) ?? [];
  const next = [post, ...existing.filter(item => item.id !== post.id)].slice(0, 10);
  prependedFeedStore.set(viewerKey, next);
  for (const listener of prependListeners) {
    listener(viewerKey, post);
  }
}

export function rememberPostSnapshots(
  viewer: Pick<ActorContext, "kind" | "id">,
  posts: readonly CommunityPost[],
): void {
  for (const post of posts) {
    postSnapshotStore.set(makeEntryKey(viewer, post.id), post);
  }
}

export function getPostSnapshot(
  viewer: Pick<ActorContext, "kind" | "id">,
  postId: string,
): CommunityPost | undefined {
  const cached = postSnapshotStore.get(makeEntryKey(viewer, postId));
  return cached ? applyPostReactionOverlay(viewer, cached) : undefined;
}

export function getPrependedFeedPosts(
  viewer: Pick<ActorContext, "kind" | "id">,
): CommunityPost[] {
  return prependedFeedStore.get(makeViewerKey(viewer)) ?? [];
}

export function subscribePrependedPosts(listener: PrependListener): () => void {
  prependListeners.add(listener);
  return () => {
    prependListeners.delete(listener);
  };
}
