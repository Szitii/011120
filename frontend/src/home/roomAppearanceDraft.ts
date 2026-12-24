import type { RoomDecor } from "./roomLayout.ts";
import { ROOM_LOCAL_SLOTS, type LocalArtworkIndex, type RoomArtworkDraft } from "./roomLocalArtwork.ts";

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

/**
 * Whether saving a draft writes pictures on this device, which a browser cannot do. Asking for the built-in
 * picture (null) writes nothing where nothing else is installed; with an unreadable record nobody knows that.
 */
export function writesRoomArtwork(draft: RoomArtworkDraft, installed: LocalArtworkIndex | undefined, unreadable = false): boolean {
  return ROOM_LOCAL_SLOTS.some(slot => draft[slot] === null ? unreadable || !!installed?.[slot] : draft[slot] !== undefined);
}

export function previewRoomArtwork<T extends string | number>(base: Partial<Record<keyof RoomArtworkDraft, T>>,
  draft: RoomArtworkDraft): Partial<Record<keyof RoomArtworkDraft, string | number>> {
  const result: Partial<Record<keyof RoomArtworkDraft, string | number>> = { ...base };
  for (const slot of ["slot_window", "slot_rug"] as const) {
    const source = draft[slot];
    if (source === null) delete result[slot];
    else if (source !== undefined) result[slot] = source;
  }
  return result;
}
