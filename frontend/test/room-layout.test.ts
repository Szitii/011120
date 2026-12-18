import { test } from "node:test";
import assert from "node:assert/strict";
import { applyRoomDecor, DEFAULT_ROOM_LAYOUT, encodeRoomLayout, hideRoomSlot, ORIGINAL_DECOR, parseRoomLayout, restoreRoomDecor, SIMPLE_DECOR } from "../src/home/roomLayout.ts";
import { homeStorageKey } from "../src/home/keys.ts";

test("免费搭配应用后重读一致，撤销能恢复原布置", () => {
  const applied = applyRoomDecor(DEFAULT_ROOM_LAYOUT, SIMPLE_DECOR);
  const restored = parseRoomLayout(encodeRoomLayout(applied));
  assert.deepEqual(restored.applied, SIMPLE_DECOR);
  assert.deepEqual(restored.previous, ORIGINAL_DECOR);
  assert.deepEqual(restoreRoomDecor(restored), DEFAULT_ROOM_LAYOUT);
  assert.deepEqual(applyRoomDecor(restored, SIMPLE_DECOR), restored);
});

test("草稿与应用值独立保存，未知房型和损坏记录不可写回", () => {
  const layout = { ...DEFAULT_ROOM_LAYOUT, draft: SIMPLE_DECOR };
  assert.deepEqual(parseRoomLayout(encodeRoomLayout(layout)), layout);
  for (const broken of ["", "null", "{}", encodeRoomLayout(layout).replace("fixed.v1", "fixed.v2")]) {
    assert.throws(() => parseRoomLayout(broken));
  }
});

test("简约搭配只隐藏三个无交互装饰，布置键按账号和家机隔离", () => {
  for (const id of ["slot_rug", "slot_art_left", "slot_art_right"]) assert(hideRoomSlot(id, SIMPLE_DECOR));
  for (const id of ["slot_window", "slot_bed", "slot_sofa", "slot_pet", "slot_diary"]) assert(!hideRoomSlot(id, SIMPLE_DECOR));
  const scopes = [
    { ownerId: "a", companionId: "home" },
    { ownerId: "b", companionId: "home" },
    { ownerId: "a", companionId: "other" },
  ];
  assert.equal(new Set(scopes.map(scope => homeStorageKey(scope, "room:layout"))).size, scopes.length);
});
