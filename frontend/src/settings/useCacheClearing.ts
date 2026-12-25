import { useEffect, useRef, useState } from "react";
import { Platform } from "react-native";
import { clearAppCache, readPlaybackCacheBytes } from "./cache-management";
import { cacheClearedNotice } from "./settings-words";

/** What can be downloaded again and takes up room on this phone. In a browser that is the browser's own business (`web`). */
export function useCacheClearing() {
  const [clearingCache, setClearingCache] = useState(false);
  const [cacheDone, setCacheDone] = useState(false);
  const [cacheBytes, setCacheBytes] = useState<number>();
  const [cacheNotice, setCacheNotice] = useState("");
  const cachePending = useRef(false);
  const webCache = Platform.OS === "web";

  useEffect(() => {
    if (!webCache) setCacheBytes(readPlaybackCacheBytes());
  }, [webCache]);

  /** False: it is being cleared already. */
  function prepare() {
    if (cachePending.current) return false;
    if (!webCache) setCacheBytes(readPlaybackCacheBytes());
    setCacheDone(false);
    setCacheNotice("");
    return true;
  }

  async function confirmCacheClear() {
    if (webCache || cachePending.current) return;
    cachePending.current = true;
    setClearingCache(true);
    setCacheDone(false);
    setCacheNotice("");
    try {
      const result = await clearAppCache();
      if (!result.failed) setCacheDone(true);
      setCacheNotice(cacheClearedNotice(result));
    } catch {
      setCacheNotice("未能清除缓存，请重试。");
    } finally {
      setCacheBytes(readPlaybackCacheBytes());
      cachePending.current = false;
      setClearingCache(false);
    }
  }

  return { web: webCache, bytes: cacheBytes, clearing: clearingCache, done: cacheDone, notice: cacheNotice, pending: cachePending, prepare, clear: confirmCacheClear };
}

export type CacheClearing = ReturnType<typeof useCacheClearing>;
