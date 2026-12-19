import assert from "node:assert/strict";
import { test } from "node:test";
import { ROOM_CAMERA_POSITIONS, roomCameraFrame } from "../src/room/roomCamera.ts";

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
