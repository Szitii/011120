import { OFFICIAL_ROOM_SLOTS, resolveRoomSlotPlacement, type OfficialRoomSlot, type RoomSkinSize } from "../room/roomPlacement.ts";

export const CHRISTMAS_SKIN_IDS = {
  room_base: "christmas-room-base",
  slot_window: "christmas-snow-window",
  slot_rug: "christmas-snowflake-rug",
  slot_plant: "christmas-tree",
  slot_mirror: "christmas-crystal-ball",
  slot_art_left: "christmas-bunting",
  slot_cabinet: "christmas-gingerbread-cabinet",
  slot_lamp: "christmas-candy-lamp",
  slot_table: "christmas-pudding-table",
  slot_bed: "christmas-giftbox-bed",
  slot_sofa: "christmas-bear-sofa",
} as const;

export type OfficialRoomSkinSelection = { officialId: string };
export type OfficialRoomSkin = RoomSkinSize & {
  id: string;
  slot: OfficialRoomSlot;
  title: string;
  template: "anchored-v1";
  source: number;
  foregroundSource?: number;
};

export const CHRISTMAS_ROOM_SKINS: readonly OfficialRoomSkin[] = [
  {
    id: CHRISTMAS_SKIN_IDS.room_base,
    slot: "room_base",
    title: "圣诞暖雪墙地",
    template: "anchored-v1",
    width: 720,
    height: 900,
    source: typeof require === "function" ? (require("../../assets/room_samples/room_base_christmas.png") as number) : 0,
  },
  {
    id: CHRISTMAS_SKIN_IDS.slot_window,
    slot: "slot_window",
    title: "雪夜圣诞窗",
    template: "anchored-v1",
    width: 320,
    height: 196,
    source: typeof require === "function" ? (require("../../assets/room_samples/christmas-window.png") as number) : 0,
  },
  {
    id: CHRISTMAS_SKIN_IDS.slot_rug,
    slot: "slot_rug",
    title: "雪花云朵毯",
    template: "anchored-v1",
    width: 436,
    height: 236,
    source: typeof require === "function" ? (require("../../assets/room_samples/christmas-rug.png") as number) : 0,
  },
  {
    id: CHRISTMAS_SKIN_IDS.slot_plant,
    slot: "slot_plant",
    title: "铃铛圣诞树",
    template: "anchored-v1",
    width: 156,
    height: 250,
    source: typeof require === "function" ? (require("../../assets/room_samples/christmas-plant.png") as number) : 0,
  },
  {
    id: CHRISTMAS_SKIN_IDS.slot_mirror,
    slot: "slot_mirror",
    title: "圣诞水晶球",
    template: "anchored-v1",
    width: 120,
    height: 166,
    source: typeof require === "function" ? (require("../../assets/room_samples/christmas-mirror.png") as number) : 0,
  },
  {
    id: CHRISTMAS_SKIN_IDS.slot_art_left,
    slot: "slot_art_left",
    title: "圣诞彩旗挂饰",
    template: "anchored-v1",
    width: 172,
    height: 76,
    source: typeof require === "function" ? (require("../../assets/room_samples/christmas-art-left.png") as number) : 0,
  },
  {
    id: CHRISTMAS_SKIN_IDS.slot_cabinet,
    slot: "slot_cabinet",
    title: "姜饼屋边柜",
    template: "anchored-v1",
    width: 218,
    height: 300,
    source: typeof require === "function" ? (require("../../assets/room_samples/christmas-cabinet.png") as number) : 0,
  },
  {
    id: CHRISTMAS_SKIN_IDS.slot_lamp,
    slot: "slot_lamp",
    title: "拐杖糖落地灯",
    template: "anchored-v1",
    width: 100,
    height: 190,
    source: typeof require === "function" ? (require("../../assets/room_samples/christmas-lamp.png") as number) : 0,
  },
  {
    id: CHRISTMAS_SKIN_IDS.slot_table,
    slot: "slot_table",
    title: "糖霜布丁茶几",
    template: "anchored-v1",
    width: 204,
    height: 128,
    source: typeof require === "function" ? (require("../../assets/room_samples/christmas-table.png") as number) : 0,
  },
  {
    id: CHRISTMAS_SKIN_IDS.slot_bed,
    slot: "slot_bed",
    title: "礼盒双人床",
    template: "anchored-v1",
    width: 248,
    height: 316,
    source: typeof require === "function" ? (require("../../assets/room_samples/christmas-bed.png") as number) : 0,
    foregroundSource: typeof require === "function" ? (require("../../assets/room_samples/christmas-bed-quilt.png") as number) : 0,
  },
  {
    id: CHRISTMAS_SKIN_IDS.slot_sofa,
    slot: "slot_sofa",
    title: "白熊爪印沙发",
    template: "anchored-v1",
    width: 252,
    height: 202,
    source: typeof require === "function" ? (require("../../assets/room_samples/christmas-sofa.png") as number) : 0,
    foregroundSource: typeof require === "function" ? (require("../../assets/room_samples/christmas-sofa-front.png") as number) : 0,
  },
];

export function resolveOfficialRoomSkin(slot: OfficialRoomSlot, selection: OfficialRoomSkinSelection,
  catalog: readonly OfficialRoomSkin[] = CHRISTMAS_ROOM_SKINS): OfficialRoomSkin | undefined {
  const skin = catalog.find(item => item.id === selection.officialId && item.slot === slot);
  return skin?.template === "anchored-v1" && resolveRoomSlotPlacement(slot, skin) ? skin : undefined;
}

export function christmasRoomSkins(catalog: readonly OfficialRoomSkin[] = CHRISTMAS_ROOM_SKINS) {
  return OFFICIAL_ROOM_SLOTS.flatMap(slot => {
    const skin = resolveOfficialRoomSkin(slot, { officialId: CHRISTMAS_SKIN_IDS[slot] }, catalog);
    return skin ? [skin] : [];
  });
}
