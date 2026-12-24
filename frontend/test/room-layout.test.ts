import { test } from "node:test";
import assert from "node:assert/strict";
import { applyRoomDecor, DEFAULT_ROOM_LAYOUT, encodeRoomLayout, encodeRoomLookRecipe, hideRoomSlot, MAX_ROOM_LOOKS, ORIGINAL_DECOR, parseRoomLayout, parseRoomLookRecipe, renameRoomLook, restoreRoomDecor, saveRoomLook, SIMPLE_DECOR } from "../src/home/roomLayout.ts";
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

test("多套搭配可与旧存档共存，应用和撤销保留收藏", () => {
  assert.deepEqual(parseRoomLayout('{"version":1,"room":"pixel.fixed.v1","draft":{"rug":true,"wallArt":true},"applied":{"rug":true,"wallArt":true}}'), DEFAULT_ROOM_LAYOUT);
  const saved = saveRoomLook(DEFAULT_ROOM_LAYOUT, " 客厅 ", SIMPLE_DECOR);
  assert(saved);
  const twoLooks = saveRoomLook(saved, "日常", ORIGINAL_DECOR);
  assert(twoLooks);
  const reloaded = parseRoomLayout(encodeRoomLayout(applyRoomDecor(twoLooks, SIMPLE_DECOR)));
  assert.deepEqual(reloaded.looks, [{ name: "客厅", decor: SIMPLE_DECOR }, { name: "日常", decor: ORIGINAL_DECOR }]);
  assert.deepEqual(restoreRoomDecor(reloaded).looks, reloaded.looks);
  assert.deepEqual(saveRoomLook(saved, "客厅", ORIGINAL_DECOR), undefined);
});

test("达到上限或损坏的搭配列表不会静默覆盖原数据", () => {
  const looks = Array.from({ length: MAX_ROOM_LOOKS }, (_, index) => ({ name: `搭配 ${index}`, decor: ORIGINAL_DECOR }));
  assert.equal(saveRoomLook({ ...DEFAULT_ROOM_LAYOUT, looks }, "另一套", SIMPLE_DECOR), undefined);
  assert.equal(saveRoomLook(DEFAULT_ROOM_LAYOUT, "换\n行", SIMPLE_DECOR), undefined);
  assert.throws(() => parseRoomLayout(encodeRoomLayout({ ...DEFAULT_ROOM_LAYOUT, looks: [looks[0], looks[0]] })));
});

test("搭配重命名与配方编解码校验不变量", () => {
  const s1 = saveRoomLook(DEFAULT_ROOM_LAYOUT, "暖阳", SIMPLE_DECOR);
  assert(s1);
  const s2 = saveRoomLook(s1, "深夜", ORIGINAL_DECOR);
  assert(s2);

  const renamed = renameRoomLook(s2, "暖阳", " 清晨 ");
  assert.deepEqual(renamed?.looks, [
    { name: "清晨", decor: SIMPLE_DECOR },
    { name: "深夜", decor: ORIGINAL_DECOR },
  ]);
  assert.equal(renameRoomLook(s2, "暖阳", "深夜"), undefined);
  assert.equal(renameRoomLook(s2, "不存在", "新名字"), undefined);

  const recipeText = encodeRoomLookRecipe(" 清晨 ", { rug: false, wallArt: true });
  assert.deepEqual(parseRoomLookRecipe(recipeText), {
    name: "清晨",
    decor: { rug: false, wallArt: true, wallArtLeft: true, wallArtRight: true },
  });
  assert.equal(parseRoomLookRecipe('{"v":2,"kind":"home.look","name":"坏","decor":{"rug":true,"wallArt":true}}'), undefined);
  assert.equal(parseRoomLookRecipe("not json"), undefined);
});

test("房间配方保留独立左右墙并给旧版兼容字段写入两侧并集", () => {
  for (const [left, right] of [[true, false], [false, true], [false, false]]) {
    const decor = { rug: true, wallArt: false, wallArtLeft: left, wallArtRight: right };
    const decoded = parseRoomLookRecipe(encodeRoomLookRecipe("圣诞小屋", decor));
    assert.deepEqual(decoded?.decor, { ...decor, wallArt: left || right });
  }
});

test("房间配方优先使用单侧字段，并兼容只有 wallArt 的旧记录", () => {
  const recipe = (decor: unknown) => parseRoomLookRecipe(JSON.stringify({
    v: 1, kind: "home.look", name: "小家", decor,
  }))!.decor;
  const explicit = recipe({ rug: true, wallArt: false, wallArtLeft: true, wallArtRight: false });
  assert.equal(hideRoomSlot("slot_art_left", explicit), false);
  assert.equal(hideRoomSlot("slot_art_right", explicit), true);
  for (const wallArt of [true, false]) {
    const legacy = recipe({ rug: true, wallArt });
    assert.equal(hideRoomSlot("slot_art_left", legacy), !wallArt);
    assert.equal(hideRoomSlot("slot_art_right", legacy), !wallArt);
  }
});
