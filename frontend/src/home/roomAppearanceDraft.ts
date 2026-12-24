import type { RoomDecor } from "./roomLayout.ts";
import { OFFICIAL_ROOM_SLOTS } from "../room/roomPlacement.ts";
import { christmasRoomSkins, type OfficialRoomSkin } from "./roomChristmasArtwork.ts";
import type { RoomArtworkDraft, RoomArtworkSelection } from "./roomLocalArtwork.ts";

export type RoomAppearanceDraft = { decor: RoomDecor; artwork: RoomArtworkDraft };

export type PlazaArtworkChoice = {
  simplePreset?: boolean;
  slotWindow?: number | null;
  slotRug?: number | null;
};
export type PlazaArtworkMask = { window: boolean; rug: boolean; wallArt: boolean };

export function plazaAppearanceDraft(item: PlazaArtworkChoice, mask: PlazaArtworkMask, base: RoomDecor): RoomAppearanceDraft {
  const decor = { ...base };
  const artwork: RoomArtworkDraft = {};
  if (item.simplePreset) {
    if (mask.rug) decor.rug = false;
    if (mask.wallArt) {
      decor.wallArt = false;
      decor.wallArtLeft = false;
      decor.wallArtRight = false;
    }
  }
  if (item.slotWindow !== undefined && mask.window) artwork.slot_window = item.slotWindow;
  if (item.slotRug !== undefined && mask.rug) {
    artwork.slot_rug = item.slotRug;
    decor.rug = true;
  }
  return { decor, artwork };
}

export function sameArtworkSource(left: RoomArtworkSelection[keyof RoomArtworkSelection],
  right: RoomArtworkSelection[keyof RoomArtworkSelection]): boolean {
  return typeof left === "object" && typeof right === "object"
    ? left.officialId === right.officialId : left === right;
}

export function previewRoomArtwork(base: RoomArtworkSelection, draft: RoomArtworkDraft): RoomArtworkSelection {
  const result: RoomArtworkSelection = { ...base };
  for (const slot of OFFICIAL_ROOM_SLOTS) {
    const source = draft[slot];
    if (source === null) delete result[slot];
    else if (source !== undefined) result[slot] = source;
  }
  return result;
}

export function christmasRoomAppearance(base: RoomDecor, catalog?: readonly OfficialRoomSkin[]): RoomAppearanceDraft | undefined {
  const skins = christmasRoomSkins(catalog);
  if (skins.length !== OFFICIAL_ROOM_SLOTS.length) return undefined;
  const artwork: RoomArtworkDraft = {};
  for (const skin of skins) artwork[skin.slot] = { officialId: skin.id };
  return { artwork, decor: { ...base, rug: true, wallArt: true, wallArtLeft: true, wallArtRight: false } };
}
