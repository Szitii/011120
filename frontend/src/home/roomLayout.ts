export type RoomDecor = {
  rug: boolean;
  wallArt: boolean;
  wallArtLeft?: boolean;
  wallArtRight?: boolean;
};

export const ORIGINAL_DECOR: RoomDecor = { rug: true, wallArt: true };
export const SIMPLE_DECOR: RoomDecor = { rug: false, wallArt: false };

export type SavedRoomLook = { name: string; decor: RoomDecor };
export const MAX_ROOM_LOOKS = 8;
export const MAX_ROOM_LOOK_NAME = 20;
export const MAX_ROOM_RECIPE_LENGTH = 1024;

export type RoomLayout = { draft: RoomDecor; applied: RoomDecor; previous?: RoomDecor; looks?: SavedRoomLook[] };
export const DEFAULT_ROOM_LAYOUT: RoomLayout = { draft: ORIGINAL_DECOR, applied: ORIGINAL_DECOR };

export function resolvedWallArtLeft(decor: RoomDecor): boolean {
  return decor.wallArtLeft ?? decor.wallArt;
}

export function resolvedWallArtRight(decor: RoomDecor): boolean {
  return decor.wallArtRight ?? decor.wallArt;
}

export function sameDecor(left: RoomDecor, right: RoomDecor): boolean {
  return left.rug === right.rug
    && resolvedWallArtLeft(left) === resolvedWallArtLeft(right)
    && resolvedWallArtRight(left) === resolvedWallArtRight(right);
}

function parseDecor(value: unknown): RoomDecor {
  if (!value || typeof value !== "object" || !("rug" in value) || typeof value.rug !== "boolean"
    || !("wallArt" in value) || typeof value.wallArt !== "boolean") throw new Error("Invalid room decor");
  const record = value as Record<string, unknown>;
  const result: RoomDecor = { rug: value.rug, wallArt: value.wallArt };
  if (typeof record.wallArtLeft === "boolean") result.wallArtLeft = record.wallArtLeft;
  if (typeof record.wallArtRight === "boolean") result.wallArtRight = record.wallArtRight;
  return result;
}

export function normalizeRoomLookName(input: string): string | undefined {
  const name = input.trim();
  return name && Array.from(name).length <= MAX_ROOM_LOOK_NAME && !/[\p{Cc}\u2028\u2029]/u.test(name) ? name : undefined;
}

function parseRoomLooks(value: unknown): SavedRoomLook[] {
  if (!Array.isArray(value) || value.length > MAX_ROOM_LOOKS) throw new Error("Invalid saved room looks");
  const names = new Set<string>();
  return value.map(item => {
    const name = typeof item?.name === "string" ? normalizeRoomLookName(item.name) : undefined;
    if (!name || names.has(name)) throw new Error("Invalid saved room look name");
    names.add(name);
    return { name, decor: parseDecor(item.decor) };
  });
}

export function parseRoomLayout(raw: string | null): RoomLayout {
  if (raw === null) return DEFAULT_ROOM_LAYOUT;
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || !("version" in parsed) || parsed.version !== 1
    || !("room" in parsed) || parsed.room !== "pixel.fixed.v1"
    || !("draft" in parsed) || !("applied" in parsed)) throw new Error("Unsupported room layout");
  const draft = parseDecor(parsed.draft);
  const applied = parseDecor(parsed.applied);
  return {
    draft, applied,
    ...("previous" in parsed ? { previous: parseDecor(parsed.previous) } : {}),
    ...("looks" in parsed ? { looks: parseRoomLooks(parsed.looks) } : {}),
  };
}

export function encodeRoomLayout(layout: RoomLayout): string {
  return JSON.stringify({ version: 1, room: "pixel.fixed.v1", ...layout });
}

export function inspectRoomLayout(raw: string | null):
  | { kind: "ready"; value: RoomLayout }
  | { kind: "incompatible" }
  | { kind: "corrupt"; raw: string } {
  if (raw === null) return { kind: "ready", value: DEFAULT_ROOM_LAYOUT };
  try {
    const header: unknown = JSON.parse(raw);
    if (header && typeof header === "object" &&
      (("version" in header && header.version !== 1) ||
        ("room" in header && header.room !== "pixel.fixed.v1"))) return { kind: "incompatible" };
    return { kind: "ready", value: parseRoomLayout(raw) };
  } catch {
    return { kind: "corrupt", raw };
  }
}

export function applyRoomDecor(layout: RoomLayout, draft: RoomDecor): RoomLayout {
  if (sameDecor(layout.applied, draft)) return { ...layout, draft };
  return { ...layout, draft, applied: draft, previous: layout.applied };
}

export function restoreRoomDecor(layout: RoomLayout): RoomLayout {
  if (!layout.previous) return layout;
  const { previous, ...rest } = layout;
  return { ...rest, draft: previous, applied: previous };
}

export function saveRoomLook(layout: RoomLayout, name: string, decor: RoomDecor): RoomLayout | undefined {
  const normalized = normalizeRoomLookName(name);
  const looks = layout.looks ?? [];
  if (!normalized || looks.length >= MAX_ROOM_LOOKS || looks.some(look => look.name === normalized)) return undefined;
  return { ...layout, looks: [...looks, { name: normalized, decor }] };
}

export function renameRoomLook(layout: RoomLayout, currentName: string, nextName: string): RoomLayout | undefined {
  const normalized = normalizeRoomLookName(nextName);
  const looks = layout.looks ?? [];
  if (!normalized || !looks.some(look => look.name === currentName)) return undefined;
  if (currentName !== normalized && looks.some(look => look.name === normalized)) return undefined;
  return {
    ...layout,
    looks: looks.map(look => (look.name === currentName ? { ...look, name: normalized } : look)),
  };
}

export function encodeRoomLookRecipe(name: string, decor: RoomDecor): string {
  const normalized = normalizeRoomLookName(name) ?? "我的搭配";
  const wallArtLeft = resolvedWallArtLeft(decor);
  const wallArtRight = resolvedWallArtRight(decor);
  return JSON.stringify({ v: 1, kind: "home.look", name: normalized,
    decor: { rug: decor.rug, wallArt: wallArtLeft || wallArtRight, wallArtLeft, wallArtRight } });
}

export function parseRoomLookRecipe(raw: string): SavedRoomLook | undefined {
  if (raw.length > MAX_ROOM_RECIPE_LENGTH) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw.trim());
    if (!parsed || typeof parsed !== "object") return undefined;
    const record = parsed as Record<string, unknown>;
    if (record.v !== 1 || record.kind !== "home.look" || typeof record.name !== "string") return undefined;
    const name = normalizeRoomLookName(record.name);
    if (!name) return undefined;
    const decor = parseDecor(record.decor);
    return { name, decor };
  } catch {
    return undefined;
  }
}

export function hideRoomSlot(id: string, decor: RoomDecor): boolean {
  if (id === "slot_rug") return !decor.rug;
  if (id === "slot_art_left") return !resolvedWallArtLeft(decor);
  if (id === "slot_art_right") return !resolvedWallArtRight(decor);
  return false;
}
