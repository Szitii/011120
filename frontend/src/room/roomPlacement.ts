export const ROOM_LOGICAL_WIDTH = 360;
export const ROOM_LOGICAL_HEIGHT = 450;
export const ROOM_EXPORT_SCALE = 2;

export const OFFICIAL_ROOM_SLOTS = [
  "room_base",
  "slot_window",
  "slot_rug",
  "slot_plant",
  "slot_mirror",
  "slot_art_left",
  "slot_cabinet",
  "slot_lamp",
  "slot_table",
  "slot_bed",
  "slot_sofa",
] as const;
export type OfficialRoomSlot = typeof OFFICIAL_ROOM_SLOTS[number];

export const ROOM_WINDOW_SILL_OFFSET = 170;

const templates = {
  room_base: { x: 360, y: 450, maxWidth: 720, maxHeight: 900, anchor: "center" },
  slot_window: { x: 378, y: 242, maxWidth: 360, maxHeight: 216, anchor: "sill" },
  slot_rug: { x: 418, y: 648, maxWidth: 436, maxHeight: 300, anchor: "center" },
  slot_plant: { x: 88, y: 766, maxWidth: 156, maxHeight: 300, anchor: "bottom-center" },
  slot_mirror: { x: 652, y: 612, maxWidth: 120, maxHeight: 280, anchor: "bottom-center" },
  slot_art_left: { x: 106, y: 40, maxWidth: 172, maxHeight: 136, anchor: "top-center" },
  slot_cabinet: { x: 587, y: 387, maxWidth: 240, maxHeight: 300, anchor: "bottom-center" },
  slot_lamp: { x: 658, y: 450, maxWidth: 100, maxHeight: 240, anchor: "bottom-center" },
  slot_table: { x: 446, y: 720, maxWidth: 204, maxHeight: 152, anchor: "bottom-center" },
  slot_bed: { x: 132, y: 458, maxWidth: 316, maxHeight: 316, anchor: "bottom-center" },
  slot_sofa: { x: 418, y: 612, maxWidth: 252, maxHeight: 204, anchor: "bottom-center" },
} as const;

export type RoomSkinSize = { width: number; height: number };
export type RoomPlacement = RoomSkinSize & { left: number; top: number };

export function isOfficialRoomSlot(slot: string): slot is OfficialRoomSlot {
  return OFFICIAL_ROOM_SLOTS.some(candidate => candidate === slot);
}

export function resolveRoomSlotPlacement(slot: OfficialRoomSlot, { width, height }: RoomSkinSize): RoomPlacement | undefined {
  const template = templates[slot];
  if (![width, height].every(value => Number.isSafeInteger(value) && value > 0 && value % ROOM_EXPORT_SCALE === 0)
      || width > template.maxWidth || height > template.maxHeight
      || (template.anchor === "sill" && height <= ROOM_WINDOW_SILL_OFFSET)) return undefined;
  const snap = (value: number) => Math.round(value / ROOM_EXPORT_SCALE) * ROOM_EXPORT_SCALE;
  const top = template.anchor === "sill" ? template.y - ROOM_WINDOW_SILL_OFFSET
    : template.anchor === "center" ? snap(template.y - height / 2)
    : template.anchor === "bottom-center" ? template.y - height
    : template.y;
  return { left: snap(template.x - width / 2), top, width, height };
}

export function roomSlotDepth(id: string, layer: "floor_base" | "wall_back" | "dynamic_y", sortY: number): number {
  switch (id) {
    case "slot_window": return 6;
    case "slot_pet":
    case "slot_art_right": return 7;
    case "slot_cabinet": return 8;
    case "slot_lamp": return 9;
    case "slot_mirror": return 10;
    default: return layer === "floor_base" ? 2 : layer === "wall_back" ? 6 : Math.round(sortY * 1000);
  }
}
