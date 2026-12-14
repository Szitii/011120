// The cache belongs to one authenticated client. Navigation can detach a view
// without cancelling a request still needed by the timeline or share preview.
export function photoCache(resolve: (path: string) => Promise<string>, limit: number, signal?: AbortSignal) {
  const ready = new Map<string, string>();
  const pending = new Map<string, Promise<string>>();
  function remember(path: string, uri: string) {
    if (signal?.aborted) return;
    ready.delete(path);
    ready.set(path, uri);
    if (ready.size > limit) ready.delete(ready.keys().next().value!);
  }
  signal?.addEventListener("abort", () => { ready.clear(); pending.clear(); }, { once: true });
  return {
    remember,
    peek: (path: string) => ready.get(path),
    forget: (path: string) => ready.delete(path),
    load(path: string) {
      if (signal?.aborted) return Promise.reject(Error("Session ended"));
      const hit = ready.get(path);
      if (hit) return Promise.resolve(hit);
      const existing = pending.get(path);
      if (existing) return existing;
      const request = resolve(path).then(uri => {
        if (signal?.aborted) throw Error("Session ended");
        remember(path, uri);
        return uri;
      }).finally(() => pending.delete(path));
      pending.set(path, request);
      return request;
    },
  };
}
