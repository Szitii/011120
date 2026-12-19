import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clampCameraScale,
  clampCameraTranslation,
  computeAspectFillRoomSize,
  computeImmersiveViewportCropRatio,
  computeInitialCoupleTranslateX,
  computeMaxCameraPan,
  IMMERSIVE_MAX_SCALE,
  IMMERSIVE_MIN_SCALE,
  ROOM_CAMERA_POSITIONS,
  ROOM_PHOTO_SIZE,
  roomCameraFrame,
  roomPhotoCrop,
  roomPhotoSourceSize,
} from "../src/room/roomCamera.ts";

test("沉浸满高 Aspect-Fill 尺寸、双人居中与平移缩放边界钳制不露白边", () => {
  // 402x874 vertical phone viewport -> room height 874, width 699.2
  const size = computeAspectFillRoomSize(402, 874);
  assert.equal(size.height, 874);
  assert.equal(Number(size.width.toFixed(1)), 699.2);

  // At 1.0x scale: maxX = (699.2 - 402) / 2 = 148.6, maxY = 0
  const bounds1 = computeMaxCameraPan(size.width, size.height, IMMERSIVE_MIN_SCALE, 402, 874);
  assert.equal(Number(bounds1.maxX.toFixed(1)), 148.6);
  assert.equal(bounds1.maxY, 0);

  // Dragging beyond boundaries stays strictly clamped inside [-maxX, +maxX] and [-maxY, +maxY]
  assert.deepEqual(clampCameraTranslation(999, 500, bounds1.maxX, bounds1.maxY), { x: bounds1.maxX, y: 0 });
  assert.deepEqual(clampCameraTranslation(-999, -500, bounds1.maxX, bounds1.maxY), { x: -bounds1.maxX, y: 0 });
  assert.deepEqual(clampCameraTranslation(Number.NaN, Number.POSITIVE_INFINITY, bounds1.maxX, bounds1.maxY), { x: 0, y: 0 });

  // Pinch scale clamps to [1, 1.6] and expands pan bounds symmetrically
  assert.equal(clampCameraScale(0.4), IMMERSIVE_MIN_SCALE);
  assert.equal(clampCameraScale(3.0), IMMERSIVE_MAX_SCALE);
  const boundsZoom = computeMaxCameraPan(size.width, size.height, 1.5, 402, 874);
  assert(boundsZoom.maxX > bounds1.maxX);
  assert(boundsZoom.maxY > 0);

  // Couple midpoint focusing shifts towards couple side while respecting maxX
  const rightCouple = computeInitialCoupleTranslateX(0.75, 0.85, size.width, bounds1.maxX);
  assert.equal(rightCouple, -bounds1.maxX);
  const midCouple = computeInitialCoupleTranslateX(0.45, 0.55, size.width, bounds1.maxX);
  assert.equal(midCouple, 0);

  // Viewport crop ratio matches 1.0x centered vs panned viewports
  const centeredCrop = computeImmersiveViewportCropRatio(size.width, size.height, 1, 0, 0, 402, 874);
  assert.equal(Number(centeredCrop.widthRatio.toFixed(3)), Number((402 / size.width).toFixed(3)));
  assert.equal(centeredCrop.heightRatio, 1);
  const leftEdgeCrop = computeImmersiveViewportCropRatio(size.width, size.height, 1, bounds1.maxX, 0, 402, 874);
  assert.equal(leftEdgeCrop.leftRatio, 0);
  const rightEdgeCrop = computeImmersiveViewportCropRatio(size.width, size.height, 1, -bounds1.maxX, 0, 402, 874);
  assert.equal(Number((rightEdgeCrop.leftRatio + rightEdgeCrop.widthRatio).toFixed(4)), 1);
});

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
