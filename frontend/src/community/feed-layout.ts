import type { CommunityPost } from "../../../contracts/community.ts";

export type CommunityCell =
  | { kind: "modes"; key: string }
  | { kind: "status"; key: string }
  | { kind: "columns"; key: string; columns: [CommunityPost[], CommunityPost[]] }
  | { kind: "post"; key: string; post: CommunityPost };

const FEED_GROUP_SIZE = 16; // Window groups without aligning individual card heights.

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
