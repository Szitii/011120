import type { ActorContext, CommunityPost } from "../../../contracts/community.ts";

export type PostReactionSnapshot = {
  likedByMe: boolean;
  likeCount: number;
  bookmarkedByMe: boolean;
};

export type OptimisticPostEvent =
  | { type: "prepend"; post: CommunityPost }
  | { type: "replace"; tempId: string; post: CommunityPost }
  | { type: "remove"; tempId: string };

type Listener = (viewerKey: string, postId: string, state: PostReactionSnapshot) => void;
type PrependListener = (viewerKey: string, event: OptimisticPostEvent) => void;

const reactionStore = new Map<string, PostReactionSnapshot>();
const listeners = new Set<Listener>();
const prependedFeedStore = new Map<string, CommunityPost[]>();
const prependListeners = new Set<PrependListener>();
const postSnapshotStore = new Map<string, CommunityPost>();
const pendingOptimisticIds = new Set<string>();
const stableRenderKeyMap = new Map<string, string>();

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
  options?: { pending?: boolean },
): void {
  const viewerKey = makeViewerKey(viewer);
  if (options?.pending) pendingOptimisticIds.add(post.id);
  else pendingOptimisticIds.delete(post.id);
  postSnapshotStore.set(makeEntryKey(viewer, post.id), post);
  const existing = prependedFeedStore.get(viewerKey) ?? [];
  const next = [post, ...existing.filter(item => item.id !== post.id)].slice(0, 10);
  prependedFeedStore.set(viewerKey, next);
  for (const listener of prependListeners) {
    listener(viewerKey, { type: "prepend", post });
  }
}

export function replaceOptimisticPost(
  viewer: Pick<ActorContext, "kind" | "id">,
  tempId: string,
  realPost: CommunityPost,
): void {
  const viewerKey = makeViewerKey(viewer);
  pendingOptimisticIds.delete(tempId);
  pendingOptimisticIds.delete(realPost.id);
  const stableKey = stableRenderKeyMap.get(tempId) ?? tempId;
  stableRenderKeyMap.set(realPost.id, stableKey);
  postSnapshotStore.delete(makeEntryKey(viewer, tempId));
  postSnapshotStore.set(makeEntryKey(viewer, realPost.id), realPost);
  const existing = prependedFeedStore.get(viewerKey) ?? [];
  const replaced = existing.some(item => item.id === tempId)
    ? existing.map(item => (item.id === tempId ? realPost : item))
    : [realPost, ...existing.filter(item => item.id !== realPost.id)];
  prependedFeedStore.set(viewerKey, replaced.slice(0, 10));
  for (const listener of prependListeners) {
    listener(viewerKey, { type: "replace", tempId, post: realPost });
  }
}

export function removeOptimisticPost(
  viewer: Pick<ActorContext, "kind" | "id">,
  tempId: string,
): void {
  const viewerKey = makeViewerKey(viewer);
  pendingOptimisticIds.delete(tempId);
  postSnapshotStore.delete(makeEntryKey(viewer, tempId));
  const existing = prependedFeedStore.get(viewerKey) ?? [];
  prependedFeedStore.set(viewerKey, existing.filter(item => item.id !== tempId));
  for (const listener of prependListeners) {
    listener(viewerKey, { type: "remove", tempId });
  }
}

export function isOptimisticPostPending(postId: string): boolean {
  return pendingOptimisticIds.has(postId);
}

export function getStablePostRenderKey(postId: string): string {
  return stableRenderKeyMap.get(postId) ?? postId;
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

export function getCachedViewerPosts(
  viewer: Pick<ActorContext, "kind" | "id">,
): CommunityPost[] {
  const viewerKey = makeViewerKey(viewer);
  const prefix = `${viewerKey}:`;
  const list: CommunityPost[] = [...(prependedFeedStore.get(viewerKey) ?? [])];
  for (const [key, post] of postSnapshotStore.entries()) {
    if (key.startsWith(prefix)) list.push(post);
  }
  return list;
}

export function subscribePrependedPosts(listener: PrependListener): () => void {
  prependListeners.add(listener);
  return () => {
    prependListeners.delete(listener);
  };
}
