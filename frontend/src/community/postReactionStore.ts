import type { ActorContext, CommunityPost } from "../../../contracts/community.ts";

export type PostReactionSnapshot = {
  likedByMe: boolean;
  likeCount: number;
  bookmarkedByMe: boolean;
};

type Listener = (viewerKey: string, postId: string, state: PostReactionSnapshot) => void;

const reactionStore = new Map<string, PostReactionSnapshot>();
const listeners = new Set<Listener>();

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
