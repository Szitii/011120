export type FeedScrollTab = "RECOMMENDED" | "FOLLOWING";

export type FeedBucket<TPage = unknown> = {
  data?: TPage;
  loaded: boolean;
  loading: boolean;
  error: string;
  failedCursor?: string;
  pages: number;
  scrollOffset: number;
  /** Something changed since this tab was read: it is read again the next time it is in front. */
  stale?: boolean;
  /** When its first page was last read. */
  loadedAt?: number;
};

export type FeedBucketStore<TPage = unknown> = {
  identityKey: string;
  buckets: Record<FeedScrollTab, FeedBucket<TPage>>;
};

function clampScrollOffset(offset: number): number {
  return Math.max(0, Number.isFinite(offset) ? offset : 0);
}

function emptyBucket<TPage>(): FeedBucket<TPage> {
  return {
    loaded: false,
    loading: false,
    error: "",
    pages: 0,
    scrollOffset: 0,
  };
}

/** Create isolated per-tab feed buckets bound to a specific identity key. */
export function createFeedBucketStore<TPage = unknown>(
  identityKey: string,
  initialRecommendedOffset = 0,
): FeedBucketStore<TPage> {
  return {
    identityKey,
    buckets: {
      RECOMMENDED: {
        ...emptyBucket<TPage>(),
        scrollOffset: clampScrollOffset(initialRecommendedOffset),
      },
      FOLLOWING: emptyBucket<TPage>(),
    },
  };
}

/** Reset buckets when switching identity so cached posts and scroll offsets never leak across accounts. */
export function syncFeedBucketIdentity<TPage>(
  store: FeedBucketStore<TPage>,
  identityKey: string,
): FeedBucketStore<TPage> {
  if (store.identityKey === identityKey) return store;
  return createFeedBucketStore<TPage>(identityKey, 0);
}

/** Update a single tab bucket without affecting the other tab bucket. */
export function updateFeedBucket<TPage>(
  store: FeedBucketStore<TPage>,
  tab: FeedScrollTab,
  updater: (bucket: FeedBucket<TPage>) => FeedBucket<TPage>,
): FeedBucketStore<TPage> {
  const prev = store.buckets[tab];
  const next = updater(prev);
  if (next === prev) return store;
  return {
    ...store,
    buckets: {
      ...store.buckets,
      [tab]: next,
    },
  };
}

/** Record the latest scroll offset for a specific feed tab. */
export function recordBucketScrollOffset<TPage>(
  store: FeedBucketStore<TPage>,
  tab: FeedScrollTab,
  offset: number,
): FeedBucketStore<TPage> {
  const clamped = clampScrollOffset(offset);
  if (store.buckets[tab].scrollOffset === clamped) return store;
  return updateFeedBucket(store, tab, bucket => ({
    ...bucket,
    scrollOffset: clamped,
  }));
}

/** What is being read for this tab was asked before the change, so it no longer counts. The old rows stay until the new ones are here. */
export function markFeedStale<TPage>(store: FeedBucketStore<TPage>, tab: FeedScrollTab): FeedBucketStore<TPage> {
  return updateFeedBucket(store, tab, bucket => ({ ...bucket, stale: true, loading: false }));
}

/** Whether `tab` is read when it comes in front: not while it is being read, nor when what it holds still counts. */
export function shouldFetchFeedBucket<TPage>(
  store: FeedBucketStore<TPage>,
  tab: FeedScrollTab,
): boolean {
  const bucket = store.buckets[tab];
  return !bucket.loading && (bucket.stale === true || (!bucket.loaded && bucket.data === undefined));
}

export const FEED_MAX_AGE_MS = 10 * 60_000;
/** On an empty tab there is no place to lose, and the first post may be there by now. */
export const EMPTY_FEED_MAX_AGE_MS = 15_000;
const NEAR_TOP = 80;

/** Somebody comes back to a tab read a while ago: at its top it is read again, further down that is offered, so nobody loses their place. */
export function feedOnReturn(bucket: FeedBucket<{ items: readonly unknown[] }>, now = Date.now()): "keep" | "reload" | "offer" {
  const maxAge = bucket.data?.items.length === 0 ? EMPTY_FEED_MAX_AGE_MS : FEED_MAX_AGE_MS;
  if (!bucket.loaded || bucket.loading || now - (bucket.loadedAt ?? now) < maxAge) return "keep";
  return bucket.scrollOffset <= NEAR_TOP ? "reload" : "offer";
}
