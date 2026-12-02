import type { CommunityPost } from "../../../contracts/community.ts";

export type CommunityCell =
  | { kind: "modes"; key: string }
  | { kind: "status"; key: string }
  | { kind: "columns"; key: string; columns: [CommunityPost[], CommunityPost[]] }
  | { kind: "post"; key: string; post: CommunityPost };

const FEED_GROUP_SIZE = 16; // Window groups without aligning individual card heights.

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
  if (!isFeed) return posts.map(post => ({ kind: "post", key: post.id, post }));

  const cells: CommunityCell[] = [{ kind: "modes", key: "modes" }, { kind: "status", key: "status" }];
  for (let start = 0; start < posts.length; start += FEED_GROUP_SIZE) {
    const columns: [CommunityPost[], CommunityPost[]] = [[], []];
    posts.slice(start, start + FEED_GROUP_SIZE).forEach((post, index) => columns[index % 2]!.push(post));
    cells.push({ kind: "columns", key: `posts:${posts[start]!.id}`, columns });
  }
  return cells;
}

/**
 * 混排布局：纯文字动态使用通栏实色卡片，带图动态使用双列瀑布流交替排布。
 */
export function buildMixedCommunityCells(posts: CommunityPost[], isFeed: boolean): CommunityCell[] {
  if (!isFeed) return posts.map(post => ({ kind: "post", key: post.id, post }));

  const cells: CommunityCell[] = [{ kind: "modes", key: "modes" }, { kind: "status", key: "status" }];
  let imageBuffer: CommunityPost[] = [];

  const flushImages = () => {
    for (let start = 0; start < imageBuffer.length; start += FEED_GROUP_SIZE) {
      const slice = imageBuffer.slice(start, start + FEED_GROUP_SIZE);
      const columns: [CommunityPost[], CommunityPost[]] = [[], []];
      slice.forEach((post, idx) => columns[idx % 2]!.push(post));
      cells.push({ kind: "columns", key: `cols:${slice[0]!.id}`, columns });
    }
    imageBuffer = [];
  };

  for (const post of posts) {
    const hasImage = Array.isArray(post.media) && post.media.some(item => item.kind === "IMAGE");
    if (hasImage) {
      imageBuffer.push(post);
    } else {
      flushImages();
      cells.push({ kind: "post", key: post.id, post });
    }
  }
  flushImages();
  return cells;
}
