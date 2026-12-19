import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyRoomCameraPan,
  clampRoomCameraOffset,
  ROOM_CAMERA_POSITIONS,
  ROOM_PHOTO_SIZE,
  roomCameraDefaultOffset,
  roomCameraFrame,
  roomPhotoCrop,
  roomPhotoSourceSize,
} from "../src/room/roomCamera.ts";

test("近看镜头保持房间比例并覆盖视窗，不露出边缘空白", () => {
  for (const { id } of ROOM_CAMERA_POSITIONS) {
    const frame = roomCameraFrame(id);
    assert.equal(frame.width, frame.height);
    const left = parseFloat(frame.left);
    const top = parseFloat(frame.top);
    assert(left <= 0 && top <= 0);
    assert(left + parseFloat(frame.width) >= 100);
    assert(top + parseFloat(frame.height) >= 100);
  }
});

test("近看可覆盖左右边缘，人物镜头保持水平居中", () => {
  assert.equal(roomCameraFrame("left").left, "0%");
  assert.equal(roomCameraFrame("center").left, "-12.5%");
  assert.equal(roomCameraFrame("right").left, "-25%");
});

test("近看照片对应当前视窗并保留 720×900 的原生取样", () => {
  assert.deepEqual(roomPhotoSourceSize(), ROOM_PHOTO_SIZE);
  const source = roomPhotoSourceSize("center");
  assert.deepEqual(source, { width: 900, height: 1125 });
  assert.deepEqual(roomPhotoCrop("left", source.width, source.height), { originX: 0, originY: 68, width: 720, height: 900 });
  assert.deepEqual(roomPhotoCrop("center", source.width, source.height), { originX: 90, originY: 68, width: 720, height: 900 });
  assert.deepEqual(roomPhotoCrop("right", source.width, source.height), { originX: 180, originY: 68, width: 720, height: 900 });
  assert.deepEqual(roomPhotoCrop("right", 2700, 3375), { originX: 540, originY: 203, width: 2160, height: 2700 });
});

test("近看手势平移严格限制在视窗边界内，异常输入不越界且构图拍照同步偏移", () => {
  const origin = roomCameraDefaultOffset("center");
  // Dragging far beyond left/top and right/bottom edges clamps to [-25, 0]
  assert.deepEqual(applyRoomCameraPan(origin, 5000, 5000, 400, 500), { leftPct: 0, topPct: 0 });
  assert.deepEqual(applyRoomCameraPan(origin, -5000, -5000, 400, 500), { leftPct: -25, topPct: -25 });
  assert.deepEqual(clampRoomCameraOffset({ leftPct: Number.NaN, topPct: Number.POSITIVE_INFINITY }), {
    leftPct: -12.5,
    topPct: -7.5,
  });

  const panned = applyRoomCameraPan(origin, -20, -25, 400, 500);
  assert.deepEqual(panned, { leftPct: -17.5, topPct: -12.5 });
  assert.equal(roomCameraFrame("center", panned).left, "-17.5%");
  assert.equal(roomCameraFrame("center", panned).top, "-12.5%");
  assert.deepEqual(roomPhotoCrop("center", 900, 1125, panned), {
    originX: 126,
    originY: 113,
    width: 720,
    height: 900,
  });
});
