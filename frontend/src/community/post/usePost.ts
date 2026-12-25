import { useEffect, useMemo, useRef, useState } from "react";
import type { CommunityComment, CommunityPage, CommunityPost } from "../../../../contracts/community.ts";
import type { CommunityTarget } from "../../state/navigation";
import { formatIdentityKey } from "../request-scope.ts";
import type { CommunityPageState } from "../useCommunityPage";
import { usePageRead, type PageSource } from "../usePageRead";
import { dropPost } from "../usePostActions";

export type PostWithComments = { post: CommunityPost; rows: CommunityPage<CommunityComment> };

const NO_COMMENTS: CommunityPage<CommunityComment> = { items: [], nextCursor: null };

/** A post and the comments right under it. What is known of the post is shown at once, its comments when they are read. */
export function usePost(page: CommunityPageState, target: Extract<CommunityTarget, { type: "detail" }>) {
  const { client, viewer, store, visible } = page;
  const known = () => {
    const post = store.snapshot(target.id);
    return post && { post, rows: NO_COMMENTS };
  };
  const [commentsReady, setCommentsReady] = useState(() => !store.snapshot(target.id));
  const [replies, countReplies] = useState(0);
  /** Pages of comments that were read, by where they start: none is asked for twice. */
  const cursors = useRef(new Set<string>());
  /** How many comments the post had when they were last read here. */
  const commentsRead = useRef<number>(undefined);
  const source = useMemo<PageSource<PostWithComments>>(() => ({
    before() {
      const first = known();
      setCommentsReady(!first);
      return first;
    },
    read: client && (async ({ cursor, current, list }) => {
      if (!cursor) cursors.current.clear();
      let post!: CommunityPost;
      const rows = await list(async cursor => {
        const detail = await client.detail(viewer, target.id, cursor);
        if (cursor && current()) cursors.current.add(cursor);
        post = detail.post;
        return detail.comments;
      });
      return { post, rows };
    }),
    settle(next, started) {
      const [post] = store.remember([next.post], started);
      setCommentsReady(true);
      commentsRead.current = post.commentsCount;
      store.setCommentsCount(post.id, post.commentsCount);
      return { ...next, post };
    },
    refused(status) {
      dropPost(store, status, target.id);
      return undefined;
    },
  }), [client, store, viewer.kind, viewer.id, target]);
  const reading = usePageRead(page, source, { first: known });
  const { data, setData, load, revision, refreshes } = reading;

  useEffect(() => {
    const comments = visible ? store.snapshot(target.id)?.commentsCount : undefined;
    // Back on a post that was open further on as well: a comment came or went there.
    if (comments === undefined || commentsRead.current === undefined || comments === commentsRead.current) return;
    countReplies(value => value + 1);
    void load(undefined, true);
  }, [visible, target.id, load, store]);

  const viewerKey = formatIdentityKey(viewer);
  useEffect(() => store.subscribePostReactions((key, postId, changes) => {
    if (key === viewerKey) setData(previous => previous?.post.id === postId ? { ...previous, post: { ...previous.post, ...changes } } : previous);
  }), [store, viewerKey, setData]);

  const next = data?.rows.nextCursor;
  return {
    ...reading, commentsReady,
    nextCursor: next && !cursors.current.has(next) ? next : null,
    pagesOfComments: cursors.current.size,
    /** Counts up whenever the replies that are open are to be read again. */
    repliesRevision: revision + refreshes + replies,
    readRepliesAgain: () => countReplies(value => value + 1),
  };
}
