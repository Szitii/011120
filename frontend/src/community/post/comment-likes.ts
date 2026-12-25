import type { CommunityLike } from "../../../../contracts/community.ts";

/** What was liked here since the comments were read, by comment. The rest is as the server said it. */
export type CommentLikes = Readonly<Record<string, CommunityLike>>;

/** As it will be when the server agrees. An old count of 0 on a liked comment does not go below. */
export function toggledLike({ liked, likeCount }: CommunityLike): CommunityLike {
  return { liked: !liked, likeCount: Math.max(0, likeCount + (liked ? -1 : 1)) };
}

/** `like` left out: as it was before anything was liked here. */
export function withLike(likes: CommentLikes, key: string, like?: CommunityLike): CommentLikes {
  const { [key]: _before, ...rest } = likes;
  return like ? { ...rest, [key]: like } : rest;
}

/** Read again, the comments say themselves who likes them, except where an answer is still on its way. */
export function stillWaiting(likes: CommentLikes, waiting: ReadonlySet<string>): CommentLikes {
  return Object.fromEntries(Object.entries(likes).filter(([key]) => waiting.has(key)));
}
