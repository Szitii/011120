import assert from "node:assert/strict";
import { test } from "node:test";
import { createAvatarCache } from "../src/components/avatar-cache.ts";

test("createAvatarCache persists memory-only entries to disk on subsequent load/remember and survives restart", async () => {
  const diskFiles = new Map<string, string>();
  let failWrite = true;
  let fetches = 0;

  const cache = createAvatarCache({
    lookup(key) {
      return diskFiles.get(key);
    },
    async write(key, data) {
      if (failWrite) throw new Error("disk busy");
      const fileUri = `file:///cache/${encodeURIComponent(key)}.jpg`;
      diskFiles.set(key, fileUri);
      assert.ok(data.length > 0);
      return fileUri;
    },
  });

  // 1. Initial load when disk write transiently fails: returns dataUri in memory, not yet on disk.
  const first = await cache.load("k1", async () => {
    fetches += 1;
    return "data:image/jpeg;base64,abc";
  });
  assert.equal(first, "data:image/jpeg;base64,abc");
  assert.equal(fetches, 1);
  assert.equal(diskFiles.has("k1"), false);

  // 2. Once disk write recovers, load() or remember() must NOT skip disk write even though memory has a hit.
  failWrite = false;
  const persisted = await cache.remember("k1", "data:image/jpeg;base64,abc");
  assert.equal(persisted, "file:///cache/k1.jpg");
  assert.equal(diskFiles.get("k1"), "file:///cache/k1.jpg");

  // 3. Simulate app restart in airplane mode (memory cleared, network disabled).
  cache.clear();
  assert.equal(cache.get("k1"), "file:///cache/k1.jpg");
  const offline = await cache.load("k1", async () => {
    throw new Error("airplane mode");
  });
  assert.equal(offline, "file:///cache/k1.jpg");
});
