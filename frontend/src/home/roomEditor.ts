export const HOME_EDITOR_TABS = [
  { id: "looks", label: "搭配" },
  { id: "window", label: "窗户" },
  { id: "rug", label: "地毯" },
  { id: "art", label: "挂画" },
  { id: "lamp", label: "灯" },
  { id: "plant", label: "绿植" },
  { id: "sofa", label: "沙发" },
  { id: "bed", label: "床" },
] as const;

export type HomeEditorTab = typeof HOME_EDITOR_TABS[number]["id"];
export type WallArtSide = "left" | "right";

export const EDITABLE_ROOM_SLOTS = [
  "slot_window",
  "slot_rug",
  "slot_art_left",
  "slot_art_right",
  "slot_lamp",
  "slot_plant",
  "slot_sofa",
  "slot_bed",
] as const;

export function editorTabForRoomSlot(slotId: string): { tab: HomeEditorTab; artSide?: WallArtSide } | undefined {
  switch (slotId) {
    case "slot_window": return { tab: "window" };
    case "slot_rug": return { tab: "rug" };
    case "slot_art_left": return { tab: "art", artSide: "left" };
    case "slot_art_right": return { tab: "art", artSide: "right" };
    case "slot_lamp": return { tab: "lamp" };
    case "slot_plant": return { tab: "plant" };
    case "slot_sofa": return { tab: "sofa" };
    case "slot_bed": return { tab: "bed" };
    default: return undefined;
  }
}

export function canLeaveSlotEmpty(tab: HomeEditorTab): boolean {
  return tab === "rug" || tab === "art";
}

export function slotHighlightActive(slotId: string, tab: HomeEditorTab, artSide: WallArtSide): boolean {
  const mapped = editorTabForRoomSlot(slotId);
  if (!mapped || mapped.tab !== tab) return false;
  if (tab === "art") return mapped.artSide === artSide;
  return true;
}
