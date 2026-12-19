import { test } from "node:test";
import assert from "node:assert/strict";
import {
  clearWorkCache,
  collectWork,
  createEmptyLibrary,
  createHomeRequestGuard,
  encodeRoomLibrary,
  libraryStorageKey,
  markWorkDownloaded,
  parseRoomLibrary,
  revokeWorkEntry,
  uncollectWork,
} from "../src/home/roomLibraryStore.ts";

test("A08 作品库分离收藏与缓存状态，重复加入幂等，安全撤回禁止静默复用", () => {
  const initial = createEmptyLibrary("acc-1");
  const once = collectWork(initial, "rain-window", 1);
  const twice = collectWork(once, "rain-window", 1);
  assert.equal(twice.entries.length, 1);

  const downloaded = markWorkDownloaded(twice, "rain-window", 1, "sha-win");
  assert.equal(downloaded.entries[0]?.downloaded, true);

  // 取消收藏不卸载已下载文件
  const uncollected = uncollectWork(downloaded, "rain-window", 1);
  assert.equal(uncollected.entries.length, 1);
  assert.equal(uncollected.entries[0]?.collected, false);
  assert.equal(uncollected.entries[0]?.downloaded, true);

  // 清理缓存不删除已收藏权益
  const cachedCleared = clearWorkCache(downloaded, "rain-window", 1);
  assert.equal(cachedCleared.entries.length, 1);
  assert.equal(cachedCleared.entries[0]?.collected, true);
  assert.equal(cachedCleared.entries[0]?.downloaded, false);

  // 安全撤回后阻止重新标记为已下载
  const revoked = revokeWorkEntry(downloaded, "rain-window", 1);
  assert.equal(revoked.entries[0]?.revoked, true);
  assert.equal(revoked.entries[0]?.downloaded, false);
  const afterRevoke = markWorkDownloaded(revoked, "rain-window", 1, "sha-win");
  assert.equal(afterRevoke.entries[0]?.downloaded, false);
});

test("A05 作品库按账号隔离编解码，错账号拒绝读取", () => {
  assert.notEqual(libraryStorageKey("acc-1"), libraryStorageKey("acc-2"));
  const lib = collectWork(createEmptyLibrary("acc-1"), "check-rug", 2);
  const encoded = encodeRoomLibrary(lib);
  assert.deepEqual(parseRoomLibrary(encoded, "acc-1"), lib);
  assert.throws(() => parseRoomLibrary(encoded, "acc-2"));
});

test("清理缓存、取消收藏或首次下载回执不得复活撤回版本", () => {
  const initial = createEmptyLibrary("acc-1");
  const revokeBeforeFirstDownload = revokeWorkEntry(initial, "rain-window", 1);
  const cleaned = clearWorkCache(uncollectWork(revokeBeforeFirstDownload, "rain-window", 1), "rain-window", 1);
  const reloaded = parseRoomLibrary(encodeRoomLibrary(cleaned), "acc-1");
  assert.deepEqual(reloaded.entries, [{ workId: "rain-window", revision: 1, downloaded: false, collected: false, revoked: true }]);
  assert.equal(markWorkDownloaded(reloaded, "rain-window", 1, "late"), reloaded);
  assert.equal(collectWork(reloaded, "rain-window", 1), reloaded);
  assert.equal(markWorkDownloaded(reloaded, "rain-window", 2, "new").entries[1]?.downloaded, true);
});

test("A04/A05 快速切换或切换账号与家机时迟到响应全部作废", () => {
  const guard = createHomeRequestGuard();
  const req1 = guard.begin("acc-1", "comp-a");
  const req2 = guard.begin("acc-1", "comp-a");
  assert.equal(guard.isCurrent(req1), false);
  assert.equal(guard.isCurrent(req2), true);

  const req3 = guard.begin("acc-1", "comp-b");
  assert.equal(guard.isCurrent(req2), false);
  assert.equal(guard.isCurrent(req3), true);

  guard.invalidate();
  assert.equal(guard.isCurrent(req3), false);
});
