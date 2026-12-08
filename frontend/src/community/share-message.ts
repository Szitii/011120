export type CommunityShare = {
  kind: "post" | "comment";
  postId: string;
  commentId?: string;
  parentCommentId?: string;
  author: string;
  excerpt: string;
  imagePath?: string;
};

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
