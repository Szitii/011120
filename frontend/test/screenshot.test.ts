import test from "node:test";
import assert from "node:assert/strict";
import { matchingScreenshot } from "../src/album/screenshot.ts";

test("普通照片、过期截图和连续截屏均不能被猜作当前截图", () => {
  const shot = { mediaSubtypes: ["screenshot"], creationTime: 9000 };
  const photo = { creationTime: 10000, mediaSubtypes: [] };
  assert.equal(matchingScreenshot([photo], 10000), undefined);
  assert.equal(matchingScreenshot([shot], 14000), undefined);
  assert.equal(matchingScreenshot([shot, { ...shot, creationTime: 9999 }], 10000), undefined);
  assert.equal(matchingScreenshot([photo, shot], 10000), shot);
});

import { captureBottom } from "../src/album/screenshot.ts";
import { albumRows } from "../src/album/album-layout.ts";
import type { AlbumEntry } from "../src/album/store.ts";

test("截屏提示给输入区留位，已收缩窗口不重复避让键盘", () => {
  assert.equal(captureBottom(800, 500, 96, 52), 396);
  assert.equal(captureBottom(500, 500, 96, 52), 96);
  assert.equal(captureBottom(800, undefined, 96, 52), 96);
  assert.equal(captureBottom(310, 90, 96, 60), 250);
});

test("相册按行分组，单张独占，窄屏两列，不遗漏尾行", () => {
  const photos = Array.from({ length: 101 }, (_, i) => ({
    id: String(i), kind: "local_photo", createdAt: "2026-10-10T12:00:00Z",
  } as AlbumEntry));
  assert.equal(albumRows(photos.slice(0, 1), 390, 1)[0].tracks, 1);
  for (const [width, scale, columns] of [[390, 1, 3], [320, 1, 2], [390, 1.5, 2]]) {
    const rows = albumRows(photos, width, scale);
    assert.equal(rows.length, Math.ceil(photos.length / columns));
    assert.equal(rows.filter(row => row.month).length, 1);
    assert.deepEqual(rows.flatMap(row => row.photos), photos);
  }
});
