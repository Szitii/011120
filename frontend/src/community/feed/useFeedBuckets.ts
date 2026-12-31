import { useCallback, useEffect, useRef, useState } from "react";
import type { CommunityFeedMode } from "../../../../contracts/community.ts";
import { ApiProblemError, safeClientMessage } from "../../api/errors.ts";
import { useAppIsActive } from "../../state/useAppIsActive";
import { sortRecommendedPosts } from "../feed-layout";
import {
  createFeedBucketStore, feedOnReturn, markFeedStale, recordBucketScrollOffset, shouldFetchFeedBucket, syncFeedBucketIdentity, updateFeedBucket,
  type FeedScrollTab,
} from "../feed-scroll.ts";
import { clearPostMedia } from "../PostImage.tsx";
import { feedAfterChanges, feedAfterEvent, type PostFeed } from "../post-rows";
import { mergeRows, readPages } from "../read-pages";
import { CommunityRequestScope, formatIdentityKey } from "../request-scope.ts";
import type { CommunityPageState } from "../useCommunityPage";

/** The two tabs of the feed: what was read of each, when it is read again, and which one is in front. */
export function useFeedBuckets({
  client, viewer, store, visible, revision, followRevision, initialScrollY, social, tookOwn, active, identityGuard,
}: CommunityPageState) {
  const [mode, setMode] = useState<FeedScrollTab>("RECOMMENDED");
  const scopes = useRef<Record<FeedScrollTab, CommunityRequestScope>>({
    RECOMMENDED: new CommunityRequestScope(),
    FOLLOWING: new CommunityRequestScope(),
  });
  const [feed, setFeed] = useState<PostFeed>(() => createFeedBucketStore(formatIdentityKey(viewer), initialScrollY));
  const latest = useRef(feed);
  const update = useCallback((updater: (previous: PostFeed) => PostFeed) => {
    const next = updater(latest.current);
    if (next === latest.current) return;
    latest.current = next;
    setFeed(next);
  }, []);

  useEffect(() => {
    const { RECOMMENDED, FOLLOWING } = scopes.current;
    return () => {
      RECOMMENDED.invalidate();
      FOLLOWING.invalidate();
    };
  }, []);

  useEffect(() => {
    const key = formatIdentityKey(viewer);
    if (latest.current.identityKey === key) return;
    scopes.current.RECOMMENDED.invalidate();
    scopes.current.FOLLOWING.invalidate();
    update(previous => syncFeedBucketIdentity(previous, key));
  }, [update, viewer.kind, viewer.id]);

  const load = useCallback(async (tab: FeedScrollTab, cursor?: string,
    { retainDepth = false, quiet = false }: { retainDepth?: boolean; quiet?: boolean } = {}) => {
    if (!client) return;
    const started = store.version();
    const current = scopes.current[tab].begin();
    const isCurrentIdentity = identityGuard.capture();
    update(previous => updateFeedBucket(previous, tab, bucket => ({
      ...bucket,
      loading: true,
      error: "",
      failedCursor: undefined,
      // Taken off now, not when the rows arrive: a change in between marks the tab again.
      stale: cursor ? bucket.stale : undefined,
    })));
    if (!cursor) {
      void client.profile(viewer).then(
        profile => {
          if (!isCurrentIdentity() || !active.current) return;
          tookOwn(profile);
          social.warm(client, viewer);
        },
        () => { if (isCurrentIdentity() && active.current) tookOwn(); },
      );
    }
    try {
      const apiMode: CommunityFeedMode = tab === "RECOMMENDED" ? "LATEST" : tab;
      const read = latest.current.buckets[tab].pages;
      const { items: rows, nextCursor, pages } = await readPages(next => client.feed(viewer, { mode: apiMode, filter: "ALL", cursor: next }), {
        cursor, depth: retainDepth && !cursor ? read : 1, current: () => current() && isCurrentIdentity(),
        arrange: page => {
          const posts = store.remember(page, started);
          return tab === "RECOMMENDED" ? sortRecommendedPosts(posts) : posts;
        },
      });
      if (!current() || !isCurrentIdentity() || !store.validRead(started)) return;
      const items = tab === "RECOMMENDED" && !cursor ? mergeRows(store.prepended(), rows) : rows;
      update(previous => updateFeedBucket(previous, tab, bucket => ({
        ...bucket,
        data: {
          items: cursor && bucket.data ? mergeRows(bucket.data.items, items) : items,
          nextCursor,
        },
        loaded: true,
        loading: false,
        error: "",
        failedCursor: undefined,
        pages: cursor ? read + 1 : pages,
        loadedAt: cursor ? bucket.loadedAt : Date.now(),
      })));
    } catch (e) {
      if (!current() || !isCurrentIdentity() || !store.validRead(started)) return;
      if (e instanceof ApiProblemError && (e.status === 401 || e.status === 403 || e.status === 404)) {
        store.reset();
        clearPostMedia();
      }
      const message = safeClientMessage(e).title;
      update(previous => updateFeedBucket(previous, tab, bucket => ({
        ...bucket,
        loading: false,
        error: quiet ? "" : message,
        failedCursor: cursor,
        // The old rows are still there, and still old.
        stale: cursor ? bucket.stale : true,
      })));
    } finally {
      if (current() && isCurrentIdentity()) {
        update(previous => updateFeedBucket(previous, tab, bucket => (
          // Still loading here: the answer was dropped, a post in it was taken away meanwhile.
          bucket.loading ? { ...bucket, loading: false, stale: cursor ? bucket.stale : true } : bucket
        )));
      }
    }
  }, [client, identityGuard, social, store, update, viewer.kind, viewer.id]);

  useEffect(() => {
    if (shouldFetchFeedBucket(latest.current, mode)) void load(mode, undefined, { retainDepth: true });
  }, [load, mode]);

  const appActive = useAppIsActive();
  const inFront = visible && appActive;
  /** The tab that was offered to be read again, by when it was read: read since, the offer is gone. */
  const [offered, offer] = useState<number>();
  useEffect(() => {
    if (!inFront) return;
    if (shouldFetchFeedBucket(latest.current, mode)) {
      void load(mode, undefined, { retainDepth: true });
      return;
    }
    const bucket = latest.current.buckets[mode];
    const next = feedOnReturn(bucket);
    if (next === "reload") void load(mode, undefined, { quiet: true });
    offer(next === "offer" ? bucket.loadedAt : undefined);
  }, [inFront, load, mode]);

  const viewerKey = formatIdentityKey(viewer);
  useEffect(() => store.subscribePrependedPosts((key, event) => {
    if (key === viewerKey) update(previous => feedAfterEvent(previous, event));
  }), [store, update, viewerKey]);

  const seen = useRef({ revision, follows: followRevision });
  useEffect(() => {
    const postsChanged = seen.current.revision !== revision;
    if (!postsChanged && seen.current.follows === followRevision) return;
    seen.current = { revision, follows: followRevision };
    // The other tab is read when somebody goes there. A follow only changes who is in 关注.
    for (const tab of postsChanged ? ["RECOMMENDED", "FOLLOWING"] as const : ["FOLLOWING"] as const) {
      scopes.current[tab].invalidate();
      update(previous => markFeedStale(previous, tab));
    }
    if (shouldFetchFeedBucket(latest.current, mode)) void load(mode, undefined, { retainDepth: true });
  }, [load, mode, followRevision, revision, update]);

  useEffect(() => store.subscribePostReactions((key, postId, changes) => {
    if (key === viewerKey) update(previous => feedAfterChanges(previous, postId, changes));
  }), [store, update, viewerKey]);

  return {
    mode, setMode, load, buckets: feed.buckets,
    offered: offered !== undefined && offered === feed.buckets[mode].loadedAt,
    /** As it is now, not as it was last drawn. */
    bucket: (tab: FeedScrollTab) => latest.current.buckets[tab],
    // Nothing on the screen depends on it, so nothing is drawn again for it.
    keepOffset: (tab: FeedScrollTab, offset: number) => { latest.current = recordBucketScrollOffset(latest.current, tab, offset); },
    clearError: () => update(previous => updateFeedBucket(previous, mode, bucket => ({ ...bucket, error: "" }))),
  };
}
