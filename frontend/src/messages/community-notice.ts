import type { CommunityNotification } from "../../../contracts/community.ts";
import type { CommunityTarget } from "../state/navigation.ts";

export function communityNoticeLabel({ kind, commentId }: { kind: string; commentId?: string | null }): string {
  switch (kind) {
    case "FOLLOW": return "关注了你";
    case "REPLY": return "回复了你的评论";
    case "COMMENT": return "评论了你的动态";
    case "LIKE": return "赞了你的动态";
    case "MENTION": return commentId ? "在评论中提及了你" : "在动态中提及了你";
    default: return "给你发来一条社区通知";
  }
}

/** The first words of the post it is about. Undefined from a server before 0.11.0, and for a notice about no post. */
export function communityNoticePost({ kind, postId, postExcerpt }: Pick<CommunityNotification, "postId" | "postExcerpt"> & { kind: string }): string | undefined {
  if (!postId || kind === "FOLLOW" || postExcerpt === undefined) return;
  return postExcerpt?.trim().replace(/\s+/g, " ") || "图片动态";
}

/** 甲、乙 / 等 12 人赞了你的动态: the latest two who liked a post, and how many people did. Apart, so that long names cut off no number. */
export function likedBy(likes: readonly { avatarId: string; name: string; description: string }[]): { name: string; description: string } {
  const names = [...new Map(likes.map(({ avatarId, name }) => [avatarId, name])).values()];
  return { name: names.slice(0, 2).join("、"), description: (names.length > 2 ? `等 ${names.length} 人` : "") + likes[0]!.description };
}

export function communityNoticeTarget({ actor, postId, commentId, parentCommentId }: Pick<CommunityNotification, "actor" | "postId" | "commentId" | "parentCommentId">): CommunityTarget {
  return postId ? { type: "detail", id: postId, commentId: commentId ?? undefined,
    ...(parentCommentId && commentId ? { parentCommentId } : {}) }
    : { type: "profile", id: actor.id };
}
