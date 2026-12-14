export type FeedScrollTab = "RECOMMENDED" | "FOLLOWING";

export type FeedScrollState<T = unknown> = {
  offsets: Record<FeedScrollTab, number>;
  caches: Partial<Record<FeedScrollTab, T>>;
};

function clampScrollOffset(offset: number): number {
  return Math.max(0, Number.isFinite(offset) ? offset : 0);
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
