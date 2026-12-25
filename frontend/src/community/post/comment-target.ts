/** A reply, and the root comment it stands under. */
export type ReplyPlace = { rootId: string; id: string };

/**
 * The comment the page leads to: the one just sent, or the one it was opened for. `id` is the root to look for in the
 * comments of the post; `reply` is set when what is meant stands under it. Somebody who shares a reply does not say
 * under which root it stands: that is `resolved` later.
 */
export function commentTarget({ commentId, parentCommentId, resolved, sent }: {
  commentId?: string;
  parentCommentId?: string;
  resolved?: { id: string; rootId?: string };
  sent?: ReplyPlace;
}): { id?: string; reply?: ReplyPlace } {
  const rootId = parentCommentId ?? (resolved?.id === commentId ? resolved?.rootId : undefined);
  const reply = sent ?? (rootId && commentId ? { rootId, id: commentId } : undefined);
  return { id: reply?.rootId ?? commentId, reply };
}
