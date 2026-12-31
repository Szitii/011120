import type { ChatSendInput, ChatShare, ChatShareInput } from "../../../contracts/chat.ts";
import type { CommunityComment, CommunityPost } from "../../../contracts/community.ts";

export type CommunityShareTarget = {
  kind: "post" | "comment";
  postId: string;
  commentId?: string;
  parentCommentId?: string;
};

export type CommunityShare = CommunityShareTarget & {
  author: string;
  excerpt: string;
  imagePath?: string;
};

/** What is passed on of a post, or of a comment under it. */
export function shareOf(post: CommunityPost, comment?: CommunityComment): CommunityShare {
  return {
    kind: comment ? "comment" : "post",
    postId: post.id,
    commentId: comment?.id,
    parentCommentId: comment?.parentCommentId ?? undefined,
    author: (comment ?? post).author.displayName,
    excerpt: (comment ?? post).body,
    imagePath: comment ? undefined : post.media?.find(media => media.kind === "IMAGE")?.path,
  };
}

const marker = "\n\n[011120 社区转发 v1] ";
const idPattern = /^[\w-]{1,128}$/;
const mediaPattern = /^[\w-]{1,128}\/[\w-]{1,128}\.(?:jpg|jpeg|png|webp)$/i;
export const SHARE_NOTE_LIMIT = 160;

function excerpt(text: string, limit: number) {
  return Array.from(text.replace(/[\s\u0000-\u001f\u007f]+/g, " ").trim()).slice(0, limit).join("");
}

export function formatCommunityShare(share: CommunityShare, note = ""): string {
  const label = share.kind === "comment" ? "评论" : "动态";
  return [
    `转发了 ${share.author} 的${label}`,
    share.excerpt || "（含图片）",
    note && `留言：${note}`,
  ].filter(Boolean).join("\n");
}

export function encodeCommunityShare(share: CommunityShare, note = ""): string {
  const normalized: CommunityShare = {
    kind: share.kind,
    postId: share.postId,
    ...(share.commentId ? { commentId: share.commentId } : {}),
    ...(share.parentCommentId ? { parentCommentId: share.parentCommentId } : {}),
    author: excerpt(share.author, 44) || "用户",
    excerpt: excerpt(share.excerpt, 240),
    ...(share.imagePath && mediaPattern.test(share.imagePath) ? { imagePath: share.imagePath } : {}),
  };
  const message = excerpt(note, SHARE_NOTE_LIMIT);
  const pack = () => formatCommunityShare(normalized, message) + marker + JSON.stringify({ share: normalized, note: message });
  let body = pack();
  if (body.length > 2000) {
    normalized.excerpt = excerpt(normalized.excerpt, 100);
    body = pack();
  }
  return body;
}

export function parseCommunityShare(body?: string | null): { share: CommunityShare; note: string } | undefined {
  if (!body || body.length > 2000) return;
  const index = body.lastIndexOf(marker);
  if (index < 0) return;
  try {
    const { share, note } = JSON.parse(body.slice(index + marker.length));
    if (!share || (share.kind !== "post" && share.kind !== "comment")
      || typeof share.postId !== "string" || !idPattern.test(share.postId)
      || (share.kind === "comment"
        ? typeof share.commentId !== "string" || !idPattern.test(share.commentId)
        : share.commentId !== undefined)
      || (share.parentCommentId !== undefined
        && (share.kind !== "comment" || typeof share.parentCommentId !== "string" || !idPattern.test(share.parentCommentId)))
      || typeof share.author !== "string" || typeof share.excerpt !== "string" || typeof note !== "string"
      || (share.imagePath !== undefined && (typeof share.imagePath !== "string" || !mediaPattern.test(share.imagePath)))
      || encodeCommunityShare(share, note) !== body) return;
    return { share, note };
  } catch {
    return;
  }
}


export const SHARE_UNAVAILABLE = "内容已不可见";
const SHARE_ONLY_BODY = "[分享]";

export function structuredShareInput(target: CommunityShareTarget, note: string): ChatSendInput & { share: ChatShareInput } {
  const body = note.trim();
  const share: ChatShareInput = target.kind === "post"
    ? { kind: "POST", postId: target.postId }
    : { kind: "COMMENT", postId: target.postId, commentId: target.commentId };
  return { share, ...(body ? { body } : {}) };
}

export type ShareDisplay = { available: false } | { available: true; share: CommunityShare; note: string };

export function decodeStructuredShare(card: ChatShare, body: string): ShareDisplay {
  if (card.available !== true || (card.kind === "COMMENT" && !card.commentId)) return { available: false };
  return {
    available: true,
    share: {
      kind: card.kind === "POST" ? "post" : "comment",
      postId: card.postId,
      ...(card.kind === "COMMENT" && card.commentId ? { commentId: card.commentId } : {}),
      author: card.author?.displayName || "用户",
      excerpt: card.excerpt ?? "",
      ...(card.firstImage && mediaPattern.test(card.firstImage) ? { imagePath: card.firstImage } : {}),
    },
    note: body.trim() === SHARE_ONLY_BODY ? "" : body,
  };
}
