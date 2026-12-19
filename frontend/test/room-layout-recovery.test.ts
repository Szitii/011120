import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_ROOM_LAYOUT, encodeRoomLayout, inspectRoomLayout, encodeRoomLookRecipe, MAX_ROOM_RECIPE_LENGTH, ORIGINAL_DECOR, parseRoomLookRecipe } from "../src/home/roomLayout.ts";

test("小家只允许备份并恢复实际损坏的存档，未来版本保持只读", () => {
  const valid = encodeRoomLayout(DEFAULT_ROOM_LAYOUT);
  assert.deepEqual(inspectRoomLayout(null), { kind: "ready", value: DEFAULT_ROOM_LAYOUT });
  assert.deepEqual(inspectRoomLayout(valid), { kind: "ready", value: DEFAULT_ROOM_LAYOUT });
  assert.deepEqual(inspectRoomLayout(valid.replace("fixed.v1", "fixed.v2")), { kind: "incompatible" });
  assert.deepEqual(inspectRoomLayout(valid.replace('"version":1', '"version":2')), { kind: "incompatible" });
  for (const raw of ["", "{", valid.replace('"rug":true', '"rug":"unknown"')]) {
    assert.deepEqual(inspectRoomLayout(raw), { kind: "corrupt", raw });
  }
});

test("长度超限的剪贴板配方不会进入解析", () => {
  const recipe = encodeRoomLookRecipe("原有", ORIGINAL_DECOR);
  assert.equal(parseRoomLookRecipe(recipe)?.name, "原有");
  assert.equal(parseRoomLookRecipe(recipe.padEnd(MAX_ROOM_RECIPE_LENGTH + 1)), undefined);
});
