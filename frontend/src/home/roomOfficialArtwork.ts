import type { RoomManifestSlot } from "./roomManifest";

export const OFFICIAL_ROOM_ART = {
  moon: { title: "月光窗景", sources: { slot_window: require("../../assets/room_samples/moon-window.png") as number } },
  morning: { title: "晨雾小屋", sources: { slot_window: require("../../assets/room_samples/morning-window.png") as number,
    slot_rug: require("../../assets/room_samples/woven-rug.png") as number } },
} satisfies Record<string, { title: string; sources: Partial<Record<RoomManifestSlot, number>> }>;

export type OfficialRoomArtwork = keyof typeof OFFICIAL_ROOM_ART;

export { christmasRoomSkins } from "./roomChristmasArtwork";
