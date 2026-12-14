type AvatarDisk = {
  lookup(key: string): string | undefined;
  write(key: string, data: string): Promise<string | undefined>;
};

type CacheEntry = {
  uri: string;
  persisted: boolean;
};

// The stable image component reads synchronously on mount. Check local files
// before its first render, even after the small memory index has evicted a key.
export function createAvatarCache(disk: AvatarDisk, limit = 64) {
  const memory = new Map<string, CacheEntry>();
  const pending = new Map<string, Promise<string | undefined>>();
  let generation = 0;

  function put(key: string, uri: string, persisted: boolean) {
    memory.delete(key);
    memory.set(key, { uri, persisted });
    if (memory.size > limit) memory.delete(memory.keys().next().value!);
    return uri;
  }
  function lookupDisk(key: string) {
    try {
      const local = disk.lookup(key);
      if (local) return put(key, local, true);
    } catch { /* A missing or unavailable cache can be filled from the source. */ }
  }
  function get(key: string) {
    const hit = memory.get(key);
    if (hit) return hit.uri;
    return lookupDisk(key);
  }
  async function persist(key: string, data: string, started: number) {
    const local = await disk.write(key, data).catch(() => undefined);
    if (started !== generation) return;
    return put(key, local ?? data, Boolean(local));
  }
  function load(key: string, fetchImage: () => Promise<string | undefined>) {
    const hit = memory.get(key);
    if (hit?.persisted) return Promise.resolve(hit.uri);
    const local = lookupDisk(key);
    if (local) return Promise.resolve(local);
    const request = pending.get(key);
    if (request) return request;
    const started = generation;
    const loading = (hit ? Promise.resolve(hit.uri) : fetchImage()).then(async data => {
      if (!data || started !== generation) return;
      return persist(key, data, started);
    }).catch(() => undefined).finally(() => {
      if (pending.get(key) === loading) pending.delete(key);
    });
    pending.set(key, loading);
    return loading;
  }
  function remember(key: string, data: string) {
    if (!data) return Promise.resolve(undefined);
    const local = lookupDisk(key);
    if (local) return Promise.resolve(local);
    const started = generation;
    const writing = persist(key, data, started).catch(() => undefined).finally(() => {
      if (pending.get(key) === writing) pending.delete(key);
    });
    pending.set(key, writing);
    return writing;
  }
  return {
    get, load, remember,
    clear() { generation++; memory.clear(); pending.clear(); },
  };
}
