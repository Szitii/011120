import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canLeaveSlotEmpty,
  EDITABLE_ROOM_SLOTS,
  editorTabForRoomSlot,
  HOME_EDITOR_TABS,
  RESERVED_ROOM_SLOTS,
  roomSlotLabel,
  slotHighlightActive,
} from "../src/home/roomEditor.ts";
import { hideRoomSlot, resolvedWallArtLeft, resolvedWallArtRight, sameDecor } from "../src/home/roomLayout.ts";

test("11 槽位编辑 Tab 映射、新增茶几/边柜/右角摆件与留空规则", () => {
  assert.deepEqual(HOME_EDITOR_TABS.map(t => t.label), ["搭配", "窗户", "地毯", "挂画", "灯", "绿植", "沙发", "茶几", "边柜", "右角摆件", "床"]);
  assert.deepEqual(editorTabForRoomSlot("slot_art_left"), { tab: "art", artSide: "left" });
  assert.deepEqual(editorTabForRoomSlot("slot_art_right"), { tab: "art", artSide: "right" });
  assert.deepEqual(editorTabForRoomSlot("slot_table"), { tab: "table" });
  assert.deepEqual(editorTabForRoomSlot("slot_cabinet"), { tab: "cabinet" });
  assert.deepEqual(editorTabForRoomSlot("slot_mirror"), { tab: "mirror" });
  assert.equal(RESERVED_ROOM_SLOTS.includes("slot_nightstand"), true);
  assert.equal(slotHighlightActive("slot_art_left", "art", "left"), true);
  assert.equal(slotHighlightActive("slot_art_right", "art", "left"), false);

  // 非碰撞装饰才允许留空；沙发、茶几、边柜、右角摆件与床不允许留空
  assert.equal(canLeaveSlotEmpty("rug"), true);
  assert.equal(canLeaveSlotEmpty("art"), true);
  assert.equal(canLeaveSlotEmpty("sofa"), false);
  assert.equal(canLeaveSlotEmpty("table"), false);
  assert.equal(canLeaveSlotEmpty("cabinet"), false);
  assert.equal(canLeaveSlotEmpty("mirror"), false);
  assert.equal(canLeaveSlotEmpty("bed"), false);

  // 左右挂画可独立隐藏且兼容旧存档
  const leftOnly = { rug: true, wallArt: true, wallArtLeft: true, wallArtRight: false };
  assert.equal(resolvedWallArtLeft(leftOnly), true);
  assert.equal(resolvedWallArtRight(leftOnly), false);
  assert.equal(hideRoomSlot("slot_art_left", leftOnly), false);
  assert.equal(hideRoomSlot("slot_art_right", leftOnly), true);
  assert.equal(sameDecor(leftOnly, { rug: true, wallArt: true }), false);
});

test("读屏听到的是位置的中文名，每个都不一样", () => {
  assert.deepEqual(EDITABLE_ROOM_SLOTS.map(roomSlotLabel),
    ["窗户", "地毯", "左侧挂画", "右侧挂画", "灯", "绿植", "沙发", "茶几", "边柜", "右角摆件", "床"]);
});
