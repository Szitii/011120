export const HOME_EDITOR_TABS = [
  { id: "looks", label: "搭配" },
  { id: "window", label: "窗户" },
  { id: "rug", label: "地毯" },
  { id: "art", label: "挂画" },
  { id: "lamp", label: "灯" },
  { id: "plant", label: "绿植" },
  { id: "sofa", label: "沙发" },
  { id: "table", label: "茶几" },
  { id: "cabinet", label: "边柜" },
  { id: "mirror", label: "右角摆件" },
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
  "slot_table",
  "slot_cabinet",
  "slot_mirror",
  "slot_bed",
] as const;

// 床头柜当前绘制在 room_base 底图中，预留槽位配置待美术拆层后直接接入。
export const RESERVED_ROOM_SLOTS = ["slot_nightstand"] as const;

export function editorTabForRoomSlot(slotId: string): { tab: HomeEditorTab; artSide?: WallArtSide } | undefined {
  switch (slotId) {
    case "slot_window": return { tab: "window" };
    case "slot_rug": return { tab: "rug" };
    case "slot_art_left": return { tab: "art", artSide: "left" };
    case "slot_art_right": return { tab: "art", artSide: "right" };
    case "slot_lamp": return { tab: "lamp" };
    case "slot_plant": return { tab: "plant" };
    case "slot_sofa": return { tab: "sofa" };
    case "slot_table": return { tab: "table" };
    case "slot_cabinet": return { tab: "cabinet" };
    case "slot_mirror": return { tab: "mirror" };
    case "slot_bed": return { tab: "bed" };
    default: return undefined;
  }
}

/** What a place in the room is called when read out loud. */
export function roomSlotLabel(slotId: string): string {
  const place = editorTabForRoomSlot(slotId);
  const side = place?.artSide === "left" ? "左侧" : place?.artSide === "right" ? "右侧" : "";
  return side + (HOME_EDITOR_TABS.find(tab => tab.id === place?.tab)?.label ?? "");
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
