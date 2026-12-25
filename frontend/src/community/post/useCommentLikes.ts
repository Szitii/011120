import { useEffect, useRef, useState } from "react";
import type { CommunityComment, CommunityLike } from "../../../../contracts/community.ts";
import { commentLikeErrorMessage } from "../../api/errors.ts";
import { formatIdentityKey } from "../request-scope.ts";
import type { CommunityPageState } from "../useCommunityPage";
import type { PageRead } from "../usePageRead";
import { stillWaiting, toggledLike, withLike, type CommentLikes } from "./comment-likes";

/** Likes on comments: shown at once, and taken back when the server says no. */
export function useCommentLikes({ client, viewer, active, identityGuard, setNotice }: CommunityPageState, { refreshing, refreshes }: PageRead) {
  const [likes, setLikes] = useState<CommentLikes>({});
  const waiting = useRef(new Set<string>());
  useEffect(() => { if (refreshes) setLikes(previous => stillWaiting(previous, waiting.current)); }, [refreshes]);

  const keyOf = (comment: CommunityComment) => `${formatIdentityKey(viewer)}:${comment.id}`;

  async function toggle(comment: CommunityComment) {
    if (!client?.commentLike || refreshing) return;
    const key = keyOf(comment);
    if (waiting.current.has(key)) return;
    waiting.current.add(key);
    const isCurrentIdentity = identityGuard.capture();
    const previous = likes[key];
    const next = toggledLike(previous ?? { liked: comment.likedByMe === true, likeCount: comment.likeCount ?? 0 });
    setLikes(state => withLike(state, key, next));
    try {
      const result = await client.commentLike(viewer, comment.id, next.liked);
      if (active.current && isCurrentIdentity()) setLikes(state => withLike(state, key, result));
    } catch (error) {
      if (!active.current || !isCurrentIdentity()) return;
      setLikes(state => withLike(state, key, previous));
      setNotice(commentLikeErrorMessage(error));
    } finally {
      waiting.current.delete(key);
    }
  }

  return { likeOf: (comment: CommunityComment): CommunityLike | undefined => likes[keyOf(comment)], toggle };
}
