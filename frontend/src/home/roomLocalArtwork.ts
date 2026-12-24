import { OFFICIAL_ROOM_SLOTS, type OfficialRoomSlot } from "../room/roomPlacement.ts";
import { resolveOfficialRoomSkin, type OfficialRoomSkin, type OfficialRoomSkinSelection } from "./roomChristmasArtwork.ts";
import { MAX_SLOT_SKIN_BYTES, roomSlotTemplate, type RoomManifestSlot } from "./roomManifest.ts";

export const ROOM_LOCAL_SLOTS = ["slot_window", "slot_rug"] as const;
export type LocalArtworkIndex = Partial<Record<RoomManifestSlot, string>>;
export type RoomArtworkDraft = Partial<Record<OfficialRoomSlot, string | number | OfficialRoomSkinSelection | null>>;
export type RoomArtworkSelection = Partial<Record<OfficialRoomSlot, string | number | OfficialRoomSkinSelection>>;
export type OfficialArtworkIndex = Partial<Record<OfficialRoomSlot, string>>;
export type LocalArtworkUris = Partial<Record<RoomManifestSlot, string>>;

const localNamePattern = /^roomskin-[a-z0-9]+-[a-z0-9]+\.png$/;

export function parseLocalArtworkIndex(raw: string | null): LocalArtworkIndex {
  return parseRoomArtworkRecord(raw).slots;
}

export type RoomArtworkRecord = { v: 1; slots: LocalArtworkIndex; installed: LocalArtworkIndex; official?: OfficialArtworkIndex };

export function parseRoomArtworkRecord(raw: string | null): RoomArtworkRecord {
  if (raw === null) return { v: 1, slots: {}, installed: {} };
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== "object" || !("v" in value) || value.v !== 1 ||
    !("slots" in value) || !value.slots || typeof value.slots !== "object" || Array.isArray(value.slots)) {
    throw new Error("本机素材记录版本不兼容。");
  }
  const official = "official" in value ? readOfficialArtworkIndex(value.official) : undefined;
  return { v: 1, slots: readSlotIndex(value.slots),
    installed: "installed" in value ? readSlotIndex(value.installed) : {},
    ...(official && Object.keys(official).length ? { official } : {}) };
}

function readOfficialArtworkIndex(raw: unknown): OfficialArtworkIndex {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const index: OfficialArtworkIndex = {};
  for (const slot of OFFICIAL_ROOM_SLOTS) {
    const id = (raw as Record<string, unknown>)[slot];
    if (typeof id === "string" && /^[a-z0-9][a-z0-9.-]{0,63}$/.test(id)) index[slot] = id;
  }
  return index;
}

export function installedRoomArtwork(record: RoomArtworkRecord, uris: LocalArtworkUris): RoomArtworkSelection {
  const artwork: RoomArtworkSelection = { ...uris };
  for (const slot of OFFICIAL_ROOM_SLOTS) {
    const officialId = record.official?.[slot];
    if (officialId) artwork[slot] = { officialId };
  }
  return artwork;
}

function readSlotIndex(raw: unknown): LocalArtworkIndex {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("本机素材记录无效。");
  const slots = raw as Record<string, unknown>;
  const result: LocalArtworkIndex = {};
  for (const slot of ROOM_LOCAL_SLOTS) {
    const filename = slots[slot];
    if (filename === undefined) continue;
    if (typeof filename !== "string" || !localNamePattern.test(filename)) throw new Error("本机素材记录无效。");
    result[slot] = filename;
  }
  return result;
}

export function applyOfficialArtworkDraft(current: OfficialArtworkIndex | undefined,
  draft: RoomArtworkDraft, catalog?: readonly OfficialRoomSkin[]): OfficialArtworkIndex | undefined {
  const next = { ...current };
  for (const slot of OFFICIAL_ROOM_SLOTS) {
    const choice = draft[slot];
    if (choice === undefined) continue;
    if (choice !== null && typeof choice === "object") {
      if (!resolveOfficialRoomSkin(slot, choice, catalog)) return undefined;
      next[slot] = choice.officialId;
    } else {
      delete next[slot];
    }
  }
  return next;
}

export function unusedRoomArtworkFiles(current: RoomArtworkRecord, next: RoomArtworkRecord): string[] {
  const files = (record: RoomArtworkRecord) => new Set([...Object.values(record.slots), ...Object.values(record.installed)]);
  const retained = files(next);
  return [...files(current)].filter(filename => !retained.has(filename));
}

export class RoomLocalPngError extends Error {}

export function checkRoomLocalPng(slot: RoomManifestSlot, bytes: Uint8Array): void {
  if (bytes.byteLength > MAX_SLOT_SKIN_BYTES) throw new RoomLocalPngError("单张图片不得超过 2 MiB。");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.byteLength < 45 || view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a
    || view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452) throw new RoomLocalPngError("请选择有效的 PNG 文件。");
  const spec = roomSlotTemplate(slot);
  if (view.getUint32(16) !== spec.width || view.getUint32(20) !== spec.height)
    throw new RoomLocalPngError(`请使用 ${spec.width} × ${spec.height} 的槽位模板。`);
  if (view.getUint8(24) !== 8 || view.getUint8(25) !== 6) throw new RoomLocalPngError("请导出 RGBA 8 位透明 PNG。");
  let hasImageData = false;
  for (let offset = 8; offset + 12 <= view.byteLength;) {
    const length = view.getUint32(offset);
    const type = view.getUint32(offset + 4);
    const end = offset + length + 12;
    if (end > view.byteLength) break;
    if (type === 0x6163544c || type === 0x6663544c || type === 0x66644154) throw new RoomLocalPngError("请选择静态 PNG。");
    if (type === 0x49444154 && length > 0) hasImageData = true;
    if (type === 0x49454e44 && length === 0 && end === view.byteLength && hasImageData) return;
    offset = end;
  }
  throw new RoomLocalPngError("图片数据不完整，请重新导出。");
}
