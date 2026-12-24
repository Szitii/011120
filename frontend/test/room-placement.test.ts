import assert from "node:assert/strict";
import { test } from "node:test";
import { OFFICIAL_ROOM_SLOTS, resolveRoomSlotPlacement, roomSlotDepth, ROOM_WINDOW_SILL_OFFSET } from "../src/room/roomPlacement.ts";
import { CHRISTMAS_SKIN_IDS, christmasRoomSkins, type OfficialRoomSkin } from "../src/home/roomChristmasArtwork.ts";
import { christmasRoomAppearance, previewRoomArtwork } from "../src/home/roomAppearanceDraft.ts";
import { applyOfficialArtworkDraft, installedRoomArtwork, parseRoomArtworkRecord, ROOM_LOCAL_SLOTS } from "../src/home/roomLocalArtwork.ts";
import { ORIGINAL_DECOR } from "../src/home/roomLayout.ts";

const dimensions = {
  room_base: { width: 720, height: 900 },
  slot_window: { width: 350, height: 216 },
  slot_rug: { width: 402, height: 278 },
  slot_plant: { width: 150, height: 240 },
  slot_mirror: { width: 120, height: 120 },
  slot_art_left: { width: 142, height: 46 },
  slot_cabinet: { width: 218, height: 300 },
  slot_lamp: { width: 100, height: 190 },
  slot_table: { width: 204, height: 128 },
  slot_bed: { width: 248, height: 316 },
  slot_sofa: { width: 252, height: 202 },
};
const catalog: OfficialRoomSkin[] = OFFICIAL_ROOM_SLOTS.map((slot, index) => ({
  id: CHRISTMAS_SKIN_IDS[slot], slot, source: index + 1, title: slot,
  template: "anchored-v1", ...dimensions[slot],
}));

test("新版模板保持原尺寸，居中吸附整格，矮家具贴地", () => {
  const rug = resolveRoomSlotPlacement("slot_rug", dimensions.slot_rug);
  assert.deepEqual(rug, { left: 218, top: 510, width: 402, height: 278 });
  const mirror = resolveRoomSlotPlacement("slot_mirror", dimensions.slot_mirror);
  assert.deepEqual(mirror, { left: 592, top: 492, width: 120, height: 120 });
  const window = resolveRoomSlotPlacement("slot_window", dimensions.slot_window)!;
  assert.equal(window.top + ROOM_WINDOW_SILL_OFFSET, 242);
  assert.equal(resolveRoomSlotPlacement("slot_window", { width: 350, height: 170 }), undefined);
  assert.equal(resolveRoomSlotPlacement("slot_mirror", { width: 122, height: 120 }), undefined);
  assert.equal(resolveRoomSlotPlacement("slot_rug", { width: 403, height: 278 }), undefined);
});

test("窗口、挂画、边柜、落地灯与右角摆件的层级固定", () => {
  const depth = (slot: string) => roomSlotDepth(slot, "wall_back", 0);
  assert.deepEqual(["slot_window", "slot_art_right", "slot_cabinet", "slot_lamp", "slot_mirror"].map(depth),
    [6, 7, 8, 9, 10]);
  assert.equal(depth("slot_pet"), 7);
});

test("缺资源时隐藏对应官方卡片，凑齐十一件才提供整套搭配", () => {
  assert.deepEqual(christmasRoomSkins([]), []);
  assert.equal(christmasRoomSkins().length, 11);
  assert.equal(christmasRoomAppearance(ORIGINAL_DECOR, []), undefined);
  assert.equal(christmasRoomAppearance(ORIGINAL_DECOR, catalog.slice(1)), undefined);
  const preset = christmasRoomAppearance(ORIGINAL_DECOR, catalog)!;
  assert.equal(Object.keys(preset.artwork).length, 11);
  assert.equal(preset.decor.wallArtRight, false);
  assert.equal(preset.decor.wallArtLeft, true);
  assert.deepEqual(ROOM_LOCAL_SLOTS, ["slot_window", "slot_rug"]);
});

test("官方素材可混搭、持久化和清除，并保留历史文件索引", () => {
  const legacy = { v: 1, slots: { slot_window: "roomskin-test-window.png" },
    installed: { slot_rug: "roomskin-test-rug.png" } } as const;
  const record = parseRoomArtworkRecord(JSON.stringify(legacy));
  assert.deepEqual(record, legacy);
  const preset = christmasRoomAppearance(ORIGINAL_DECOR, catalog)!;
  const official = applyOfficialArtworkDraft(undefined, preset.artwork, catalog)!;
  const saved = parseRoomArtworkRecord(JSON.stringify({ ...record, official }));
  assert.deepEqual(saved.slots, legacy.slots);
  assert.deepEqual(saved.installed, legacy.installed);
  const selection = installedRoomArtwork(saved, { slot_rug: "file:///old-rug.png" });
  assert.deepEqual(selection, preset.artwork);
  assert.deepEqual(previewRoomArtwork(selection, { slot_mirror: null }).slot_mirror, undefined);
  const restored = applyOfficialArtworkDraft(saved.official, { slot_rug: null }, catalog);
  assert.equal(restored?.slot_rug, undefined);
  assert.equal(restored?.slot_mirror, CHRISTMAS_SKIN_IDS.slot_mirror);
  assert.equal(applyOfficialArtworkDraft(saved.official,
    { slot_mirror: { officialId: CHRISTMAS_SKIN_IDS.slot_window } }, catalog), undefined);
});
