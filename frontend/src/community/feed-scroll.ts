export type FeedScrollTab = "RECOMMENDED" | "FOLLOWING";

export type FeedBucket<TPage = unknown> = {
  data?: TPage;
  loaded: boolean;
  loading: boolean;
  error: string;
  failedCursor?: string;
  pages: number;
  scrollOffset: number;
};

export type FeedBucketStore<TPage = unknown> = {
  identityKey: string;
  buckets: Record<FeedScrollTab, FeedBucket<TPage>>;
};

export type FeedScrollState<T = unknown> = {
  offsets: Record<FeedScrollTab, number>;
  caches: Partial<Record<FeedScrollTab, T>>;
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

/** Whether switching to `tab` should trigger an initial network fetch (false when bucket already has cached data or is loading). */
export function shouldFetchFeedBucket<TPage>(
  store: FeedBucketStore<TPage>,
  tab: FeedScrollTab,
): boolean {
  const bucket = store.buckets[tab];
  return !bucket.loaded && !bucket.loading && bucket.data === undefined;
}

/** Create initial per-tab scroll state for Recommended and Following feeds. */
export function createFeedScrollState<T = unknown>(
  initialRecommendedOffset = 0,
): FeedScrollState<T> {
  return {
    offsets: {
      RECOMMENDED: clampScrollOffset(initialRecommendedOffset),
      FOLLOWING: 0,
    },
    caches: {},
  };
}

/** Record the latest scroll offset for the active feed tab. */
export function recordFeedScrollOffset<T>(
  state: FeedScrollState<T>,
  tab: FeedScrollTab,
  offset: number,
): FeedScrollState<T> {
  const clamped = clampScrollOffset(offset);
  if (state.offsets[tab] === clamped) return state;
  return {
    ...state,
    offsets: {
      ...state.offsets,
      [tab]: clamped,
    },
  };
}

/** Persist the outgoing tab's offset and snapshot, and return the incoming tab's saved offset and snapshot. */
export function switchFeedTabScroll<T>(
  state: FeedScrollState<T>,
  fromTab: FeedScrollTab,
  toTab: FeedScrollTab,
  currentOffset: number,
  currentData?: T,
): {
  state: FeedScrollState<T>;
  targetOffset: number;
  cachedData?: T;
} {
  const nextOffsets: Record<FeedScrollTab, number> = {
    ...state.offsets,
    [fromTab]: clampScrollOffset(currentOffset),
  };
  const nextCaches: Partial<Record<FeedScrollTab, T>> = currentData !== undefined
    ? { ...state.caches, [fromTab]: currentData }
    : state.caches;
  return {
    state: {
      offsets: nextOffsets,
      caches: nextCaches,
    },
    targetOffset: nextOffsets[toTab] ?? 0,
    cachedData: nextCaches[toTab],
  };
}
