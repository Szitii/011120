import type { CommunityPost } from "../../../contracts/community.ts";

export type CommunityCell =
  | { kind: "modes"; key: string }
  | { kind: "status"; key: string }
  | { kind: "post"; key: string; post: CommunityPost };

export function sortRecommendedPosts(posts: readonly CommunityPost[], nowMs = Date.now()): CommunityPost[] {
  const score = (post: CommunityPost) => {
    const likes = post.likeCount ?? 0;
    const comments = post.commentsCount ?? 0;
    const ageHours = Math.max(0, (nowMs - Date.parse(post.createdAt || "")) / 3_600_000) || 0;
    return (likes * 2 + comments * 3 + 1) / Math.pow(ageHours + 2, 1.15);
  };
  return [...posts].sort((a, b) => score(b) - score(a));
}

export function buildCommunityCells(posts: CommunityPost[], isFeed: boolean): CommunityCell[] {
  const cells: CommunityCell[] = isFeed ? [{ kind: "modes", key: "modes" }, { kind: "status", key: "status" }] : [];
  return [...cells, ...posts.map(post => ({ kind: "post" as const, key: post.id, post }))];
}

export const FEED_STICKY_INDICES = [0];
/** Tabs, status and the first four posts. */
export const INITIAL_FEED_CELLS = 6;

export function compactModes(offset: number, pinned: boolean) {
  return offset > (pinned ? 8 : 16);
}
