import type { CommunityPost } from "../../../contracts/community.ts";

export type CommunityCell =
  | { kind: "modes"; key: string }
  | { kind: "status"; key: string }
  | { kind: "columns"; key: string; columns: [CommunityPost[], CommunityPost[]] }
  | { kind: "post"; key: string; post: CommunityPost };

const IMAGE_GROUP_SIZE = 16;

export function buildCommunityCells(posts: CommunityPost[], isFeed: boolean): CommunityCell[] {
  if (!isFeed) return posts.map(post => ({ kind: "post", key: post.id, post }));

  const cells: CommunityCell[] = [{ kind: "modes", key: "modes" }, { kind: "status", key: "status" }];
  let images: CommunityPost[] = [];
  function flushImages() {
    if (!images.length) return;
    const columns: [CommunityPost[], CommunityPost[]] = [[], []];
    images.forEach((post, index) => columns[index % 2]!.push(post));
    cells.push({ kind: "columns", key: `images:${images[0]!.id}`, columns });
    images = [];
  }

  for (const post of posts) {
    if (post.media?.some(media => media.kind === "IMAGE")) {
      images.push(post);
      if (images.length === IMAGE_GROUP_SIZE) flushImages();
    } else {
      flushImages();
      cells.push({ kind: "post", key: post.id, post });
    }
  }
  flushImages();
  return cells;
}
