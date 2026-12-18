export type RoomDecor = { rug: boolean; wallArt: boolean };

export const ORIGINAL_DECOR: RoomDecor = { rug: true, wallArt: true };
export const SIMPLE_DECOR: RoomDecor = { rug: false, wallArt: false };

export type RoomLayout = { draft: RoomDecor; applied: RoomDecor; previous?: RoomDecor };
export const DEFAULT_ROOM_LAYOUT: RoomLayout = { draft: ORIGINAL_DECOR, applied: ORIGINAL_DECOR };

export function sameDecor(left: RoomDecor, right: RoomDecor): boolean {
  return left.rug === right.rug && left.wallArt === right.wallArt;
}

function parseDecor(value: unknown): RoomDecor {
  if (!value || typeof value !== "object" || !("rug" in value) || typeof value.rug !== "boolean"
    || !("wallArt" in value) || typeof value.wallArt !== "boolean") throw new Error("Invalid room decor");
  return { rug: value.rug, wallArt: value.wallArt };
}

export function parseRoomLayout(raw: string | null): RoomLayout {
  if (raw === null) return DEFAULT_ROOM_LAYOUT;
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || !("version" in parsed) || parsed.version !== 1
    || !("room" in parsed) || parsed.room !== "pixel.fixed.v1"
    || !("draft" in parsed) || !("applied" in parsed)) throw new Error("Unsupported room layout");
  const draft = parseDecor(parsed.draft);
  const applied = parseDecor(parsed.applied);
  return "previous" in parsed ? { draft, applied, previous: parseDecor(parsed.previous) } : { draft, applied };
}

export function encodeRoomLayout(layout: RoomLayout): string {
  return JSON.stringify({ version: 1, room: "pixel.fixed.v1", ...layout });
}

export function applyRoomDecor(layout: RoomLayout, draft: RoomDecor): RoomLayout {
  if (sameDecor(layout.applied, draft)) return { ...layout, draft };
  return { draft, applied: draft, previous: layout.applied };
}

export function restoreRoomDecor(layout: RoomLayout): RoomLayout {
  if (!layout.previous) return layout;
  return { draft: layout.previous, applied: layout.previous };
}

export function hideRoomSlot(id: string, decor: RoomDecor): boolean {
  return (id === "slot_rug" && !decor.rug)
    || ((id === "slot_art_left" || id === "slot_art_right") && !decor.wallArt);
}
