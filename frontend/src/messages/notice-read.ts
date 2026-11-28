import type { CommunityNotification } from "../../../contracts/community.ts";
import type { CommunityTarget } from "../state/navigation.ts";

interface Notice {
  id: string;
  readAt?: string | null;
}

export async function readLoadedNotices<T extends Notice>(
  items: readonly T[],
  acknowledge: (item: T) => Promise<T>,
  isCurrent: () => boolean,
  onAcknowledged: (item: T) => void,
): Promise<{ succeeded: number; failed: number }> {
  const unread = items.filter(item => !item.readAt);
  let succeeded = 0;
  let failed = 0;
  for (const item of unread) {
    if (!isCurrent()) break;
    let next: T;
    try {
      next = await acknowledge(item);
    } catch {
      failed++;
      continue;
    }
    succeeded++;
    if (!isCurrent()) break;
    onAcknowledged(next);
  }
  return { succeeded, failed };
}

export function communityNoticeTarget(note: CommunityNotification): CommunityTarget {
  return note.postId ? { type: "detail", id: note.postId, commentId: note.commentId ?? undefined }
    : { type: "profile", id: note.actor.id };
}

export function communityNoticeLabel({ kind, commentId }: CommunityNotification): string {
  switch (kind) {
    case "FOLLOW": return "关注了你";
    case "COMMENT": return "评论了你的动态";
    case "LIKE": return "赞了你的动态";
    case "MENTION": return commentId ? "在评论中提及了你" : "在动态中提及了你";
    default: return "给你发来一条社区通知";
  }
}
