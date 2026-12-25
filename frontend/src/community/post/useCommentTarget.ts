import { useEffect, useMemo, useRef, useState } from "react";
import type { CommunityTarget } from "../../state/navigation";
import { CHROME } from "../../theme/layoutTokens";
import { findSharedCommentRoot } from "../shared-comment";
import type { CommunityPageState } from "../useCommunityPage";
import type { useKeptList } from "../useKeptScroll";
import { commentTarget, type ReplyPlace } from "./comment-target";
import type { usePost } from "./usePost";

const MAX_COMMENT_LOOKUP_PAGES = 10;

/** Leads to the comment the page was opened for, or to the reply just sent: reads on until it is there, and scrolls to it once. */
export function useCommentTarget({ client, viewer, visible, active, busy, error }: CommunityPageState, target: Extract<CommunityTarget, { type: "detail" }>,
  { data, loading, load, nextCursor, pagesOfComments }: ReturnType<typeof usePost>, list: ReturnType<typeof useKeptList>["ref"]) {
  const { commentId } = target;
  const [sent, setSent] = useState<ReplyPlace>();
  const [resolved, setResolved] = useState<{ id: string; rootId?: string }>();
  // Taken away here: nobody looks for it any more.
  const [removed, setRemoved] = useState<string>();
  const { id, reply } = commentTarget({ commentId, parentCommentId: target.parentCommentId, resolved, sent });
  const readReplies = useMemo(() => {
    const replies = client?.replies;
    return replies ? (rootId: string, cursor?: string) => replies(viewer, rootId, cursor) : undefined;
  }, [client, viewer.kind, viewer.id]);

  const roots = data?.rows.items;
  const found = Boolean(id && roots?.some(comment => comment.id === id));
  const limited = pagesOfComments >= MAX_COMMENT_LOOKUP_PAGES;
  useEffect(() => {
    if (!visible || !id || found || !nextCursor || loading || busy || error || limited) return;
    void load(nextCursor);
  }, [visible, id, found, nextCursor, loading, busy, error, limited, load]);

  // Not among the roots: it may be a reply under one of them.
  const amongReplies = Boolean(commentId && !target.parentCommentId && !found && readReplies
    && roots && !loading && !error && (!nextCursor || limited));
  useEffect(() => {
    if (!visible || !amongReplies || !commentId || !roots || !readReplies || resolved?.id === commentId) return;
    let current = true;
    void findSharedCommentRoot(roots, commentId, readReplies, () => current).then(rootId => {
      if (current) setResolved({ id: commentId, rootId });
    });
    return () => { current = false; };
  }, [visible, amongReplies, commentId, roots, readReplies, resolved?.id]);

  const positioned = useRef<string>(undefined);
  function position(id: string, offset: number) {
    if (positioned.current === id) return;
    requestAnimationFrame(() => {
      if (!active.current || positioned.current === id || !list.current) return;
      positioned.current = id;
      list.current.scrollToOffset({ offset: Math.max(0, offset - CHROME.screenInset), animated: false });
    });
  }

  const missing = id && id !== removed && !found && !loading && !error && (!nextCursor || limited);
  return {
    id, reply, position, readReplies, setSent, setRemoved,
    /** The root itself is what the page was opened for. */
    isRoot: (rootId: string) => !sent && !reply && rootId === commentId,
    status: !missing ? undefined : amongReplies && resolved?.id !== commentId ? "正在定位这条评论…"
      : nextCursor ? "暂未定位到这条评论，可以继续加载。" : "暂未定位到这条评论。",
  };
}
