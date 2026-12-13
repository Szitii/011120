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
