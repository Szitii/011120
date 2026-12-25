import { useEffect, type Dispatch, type SetStateAction } from "react";
import type { PostStore } from "./postReactionStore";
import { withChanges, withoutRow, type PostRows } from "./post-rows";
import { formatIdentityKey } from "./request-scope.ts";
import type { CommunityPageState } from "./useCommunityPage";

type WithPosts = { rows: PostRows };

/** Posts that were just read, with what the store knows better: a like on its way, a post that is gone. */
export function remembered<D extends WithPosts>(store: PostStore, next: D, started: number): D {
  return { ...next, rows: { ...next.rows, items: store.remember(next.rows.items, started) } };
}

/** A like, a comment or a removal somewhere else is seen in this list too. */
export function usePostRows<D extends WithPosts>({ store, viewer }: CommunityPageState, setData: Dispatch<SetStateAction<D | undefined>>) {
  const viewerKey = formatIdentityKey(viewer);
  useEffect(() => store.subscribePrependedPosts((key, event) => {
    if (key === viewerKey && event.type === "remove") setData(previous => previous && { ...previous, rows: withoutRow(previous.rows, event.tempId) });
  }), [store, viewerKey, setData]);
  useEffect(() => store.subscribePostReactions((key, postId, changes) => {
    if (key === viewerKey) setData(previous => previous && { ...previous, rows: withChanges(previous.rows, postId, changes) });
  }), [store, viewerKey, setData]);
}
