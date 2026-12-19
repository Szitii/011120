import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canLeaveSlotEmpty,
  editorTabForRoomSlot,
  HOME_EDITOR_TABS,
  slotHighlightActive,
} from "../src/home/roomEditor.ts";
import { hideRoomSlot, resolvedWallArtLeft, resolvedWallArtRight, sameDecor } from "../src/home/roomLayout.ts";

test("8 槽位编辑 Tab 映射、挂画左右墙拆分与留空规则", () => {
  assert.deepEqual(HOME_EDITOR_TABS.map(t => t.label), ["搭配", "窗户", "地毯", "挂画", "灯", "绿植", "沙发", "床"]);
  assert.deepEqual(editorTabForRoomSlot("slot_art_left"), { tab: "art", artSide: "left" });
  assert.deepEqual(editorTabForRoomSlot("slot_art_right"), { tab: "art", artSide: "right" });
  assert.equal(slotHighlightActive("slot_art_left", "art", "left"), true);
  assert.equal(slotHighlightActive("slot_art_right", "art", "left"), false);

  // 非碰撞装饰才允许留空；沙发与床绝不允许留空
  assert.equal(canLeaveSlotEmpty("rug"), true);
  assert.equal(canLeaveSlotEmpty("art"), true);
  assert.equal(canLeaveSlotEmpty("sofa"), false);
  assert.equal(canLeaveSlotEmpty("bed"), false);

  // 左右挂画可独立隐藏且兼容旧存档
  const leftOnly = { rug: true, wallArt: true, wallArtLeft: true, wallArtRight: false };
  assert.equal(resolvedWallArtLeft(leftOnly), true);
  assert.equal(resolvedWallArtRight(leftOnly), false);
  assert.equal(hideRoomSlot("slot_art_left", leftOnly), false);
  assert.equal(hideRoomSlot("slot_art_right", leftOnly), true);
  assert.equal(sameDecor(leftOnly, { rug: true, wallArt: true }), false);
});
