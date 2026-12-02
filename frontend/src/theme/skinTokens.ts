export type SkinId = "default" | "glacier" | "pearl" | "titanium";

export type AmbientColors = readonly [string, string, string];

export const AMBIENT_STOPS = [0, 0.48, 1] as const;

export type GlassRimStop = readonly [offset: number, color: string, opacity: number];

export interface SkinTheme {
  id: SkinId;
  name: string;
  isDark: boolean;
  background: AmbientColors;
  colors: {
    canvas: string;
    surface: string;
    ink: string;
    inkSub: string;
    inkMute: string;
    border: string;
    accent: string;
    accentFg: string;
    accentSoft: string;
    accentSoftFg: string;
    tabActive: string;
    tabInactive: string;
  };
  glass: {
    activePillFill: string;
    iconTint: string;
    border: string;
    outerRing: string;
    rimStops: readonly GlassRimStop[];
    dropletFill: string;
    tintColor: string;
    controlGlow: readonly [string, string, string];
  };
  chatBubbles: {
    humanFill: string;
    humanText: string;
    humanBorder: string;
    aiFill: string;
    aiText: string;
    aiBorder: string;
  };
  identityBadges: {
    avatarRing: string;
  };
}

const LIGHT_BASE_COLORS = {
  canvas: "#FFFFFF",
  surface: "#F6F5F0",
  ink: "#18181B",
  inkSub: "#7A7672",
  inkMute: "#9A9691",
  border: "#EAE6DF",
  accent: "#7B90AC",
  accentFg: "#FFFFFF",
  accentSoft: "#EEF2F7",
  accentSoftFg: "#354760",
  tabActive: "#354760",
  tabInactive: "#475363",
};

/** 定稿前端色卡（暖珍珠浅底 × 清透液态毛玻璃 × 冰雾/雾霾灰蓝点缀） */
const PEARL_UI = {
  background: ["#F5F0E8", "#EAE1D5", "#DDD2C2"] as const,
  white: "#FFFFFF",
  ink: "#242322",
  muted: "#7A7672",
  iceBlue: "#B4C0D4",
  accent: "#7B90AC",
  accentInk: "#354760",
  accentWash: "#E6ECF4",
  line: "#EAE6DF",
  highlight: "rgba(255,255,255,0.96)",
  shadow: "#53463C",
  sheen: ["rgba(255,255,255,0.78)", "rgba(246,245,240,0.44)", "rgba(255,255,255,0.62)"] as const,
} as const;

const LIGHT_GLASS = {
  activePillFill: "rgba(164,181,204,0.27)",
  rimStops: [
    [0, "#FFFFFF", 1], [0.30, "#F5F8FD", 0.48], [0.58, "#7D8CA3", 0.26], [0.70, "#141C2D", 0.08], [1, "#D6E2F2", 0.52],
  ],
  dropletFill: "rgba(238,247,255,0.54)",
  tintColor: "rgba(248,251,255,0.03)",
} as const;

const CLEAR = "rgba(255,255,255,0)";
const LIGHT_CONTROL_GLOW = [CLEAR, "rgba(124,156,199,0.55)", CLEAR] as const;

export const BUILTIN_SKINS: Record<SkinId, SkinTheme> = {
  default: {
    id: "default",
    name: "清透珍珠白",
    isDark: false,
    background: PEARL_UI.background,
    colors: { ...LIGHT_BASE_COLORS },
    glass: {
      ...LIGHT_GLASS,
      iconTint: PEARL_UI.accentInk,
      border: PEARL_UI.highlight,
      outerRing: "rgba(123,144,172,0.18)",
      controlGlow: LIGHT_CONTROL_GLOW,
    },
    chatBubbles: {
      humanFill: "rgba(138,158,186,0.58)",
      humanText: "#FFFFFF",
      humanBorder: "rgba(255,255,255,0.78)",
      aiFill: "rgba(255,255,255,0.44)",
      aiText: PEARL_UI.ink,
      aiBorder: "rgba(255,255,255,0.82)",
    },
    identityBadges: { avatarRing: "#FFFFFF" },
  },
  glacier: {
    id: "glacier",
    name: "冰川银雾",
    isDark: false,
    background: ["#EDF4F9", "#DCE8F2", "#CADAE8"],
    colors: { ...LIGHT_BASE_COLORS, border: "#D8E5ED", accent: "#397195", accentSoft: "#DBEEF7", accentSoftFg: "#0F4C5C", tabActive: "#0284C7" },
    glass: {
      ...LIGHT_GLASS,
      iconTint: "#0284C7",
      border: "rgba(255,255,255,0.96)",
      outerRing: "rgba(148,163,184,0.26)",
      controlGlow: LIGHT_CONTROL_GLOW,
    },
    chatBubbles: {
      humanFill: "rgba(74,148,196,0.56)",
      humanText: "#FFFFFF",
      humanBorder: "rgba(255,255,255,0.72)",
      aiFill: "rgba(255,255,255,0.44)",
      aiText: "#18181B",
      aiBorder: "rgba(255,255,255,0.82)",
    },
    identityBadges: { avatarRing: "#BAE6FD" },
  },
  pearl: {
    id: "pearl",
    name: "蜜桃珠光",
    isDark: false,
    background: ["#F7EFEF", "#EDE0E4", "#E1CFD6"],
    colors: { ...LIGHT_BASE_COLORS, border: "#EFDAE0", accent: "#A24B67", accentSoft: "#F8E5EB", accentSoftFg: "#8A3753", tabActive: "#A24B67" },
    glass: {
      ...LIGHT_GLASS,
      iconTint: "#E11D48",
      border: "rgba(255,255,255,0.96)",
      outerRing: "rgba(148,163,184,0.26)",
      controlGlow: [CLEAR, "rgba(174,113,137,0.43)", CLEAR],
    },
    chatBubbles: {
      humanFill: "rgba(186,112,138,0.58)",
      humanText: "#FFFFFF",
      humanBorder: "rgba(255,255,255,0.72)",
      aiFill: "rgba(255,255,255,0.44)",
      aiText: "#18181B",
      aiBorder: "rgba(255,255,255,0.82)",
    },
    identityBadges: { avatarRing: "#FECDD3" },
  },
  titanium: {
    id: "titanium",
    name: "午夜钛黑",
    isDark: true,
    background: ["#0A0B10", "#151B27", "#26333B"],
    colors: {
      canvas: "#0A0B10",
      surface: "#1B1E28",
      ink: "#F5F5F7",
      inkSub: "#9CA3AF",
      inkMute: "#6B7280",
      border: "#272B38",
      accent: "#F5F5F7",
      accentFg: "#0A0B10",
      accentSoft: "#222634",
      accentSoftFg: "#E2E8F0",
      tabActive: "#F5F5F7",
      tabInactive: "#94A3B8",
    },
    glass: {
      activePillFill: "rgba(212,222,238,0.20)",
      iconTint: "#E2E8F0",
      border: "rgba(255,255,255,0.22)",
      outerRing: "rgba(255,255,255,0.08)",
      rimStops: [
        [0, "#EAF1FC", 0.48], [0.34, "#AFC2DC", 0.16], [0.70, "#4B596E", 0.14], [1, "#BED2E9", 0.28],
      ],
      dropletFill: "rgba(138,165,199,0.28)",
      tintColor: "rgba(21,29,41,0.10)",
      controlGlow: [CLEAR, "rgba(144,183,226,0.62)", CLEAR],
    },
    chatBubbles: {
      humanFill: "rgba(241,245,249,0.88)",
      humanText: "#0A0B10",
      humanBorder: "rgba(255,255,255,0.42)",
      aiFill: "rgba(38,42,54,0.88)",
      aiText: "#F5F5F7",
      aiBorder: "rgba(255,255,255,0.20)",
    },
    identityBadges: { avatarRing: "#525866" },
  },
};

export function themePalette(skin: SkinTheme) {
  const tokens = skin.colors;
  return {
    background: skin.background,
    white: skin.isDark ? tokens.surface : tokens.canvas,
    ink: skin.id === "default" ? PEARL_UI.ink : tokens.ink,
    muted: tokens.inkSub,
    secondaryIcon: tokens.tabInactive,
    placeholder: skin.isDark ? "#929CB2" : "#746D67",
    accent: tokens.accent,
    accentInk: tokens.accentSoftFg,
    accentWash: tokens.accentSoft,
    iceBlue: skin.id === "default" ? PEARL_UI.iceBlue : tokens.accentSoft,
    line: tokens.border,
    onAccent: tokens.accentFg,
    highlight: skin.glass.border,
    shadow: skin.isDark ? "#000000" : PEARL_UI.shadow,
    warning: skin.isDark ? "#E5BE83" : "#8E652B",
    warningSurface: skin.isDark ? "#3A2F20" : "#FFF6E8",
    mineInk: tokens.accentSoftFg,
    anniversaryIcon: { paper: "#F1E1CD", edge: "#AA899F", cover: "#B895AD", binding: "#755E79" },
    diaryPaper: skin.isDark ? "#1C2029" : "#FAF7F1",
    roomLightGlow: { day: "rgba(208,175,132,0.19)", night: "rgba(135,164,218,0.24)" },
    roomNight: "rgba(26,34,58,0.24)",
    danger: skin.isDark ? "#F6A7AF" : "#984C59",
    affection: skin.isDark ? "#F6A7AF" : "#C87D87",
    onDark: "#F8FAFC",
    lightboxScrim: "rgba(12,14,18,0.92)",
    scrim: skin.isDark ? "rgba(0,0,0,0.58)" : "rgba(15,23,42,0.34)",
    sheen: skin.isDark ? ["#303645", "#232734", "#363D50"] as const : PEARL_UI.sheen,
  };
}

export type UiPalette = ReturnType<typeof themePalette>;

export type GlassVariant = "chrome" | "capsule" | "sheet" | "popover";

export const GLASS_MATERIAL = {
  floatingShadow: { light: "rgba(20,28,45,0.25)", dark: "rgba(0,0,0,0.27)" },
  floatingPanelTint: { light: "rgba(247,249,253,0.86)", dark: "rgba(25,32,44,0.88)" },
  well: {
    light: {
      fill: "rgba(112,126,145,0.072)",
      shadow: ["rgba(37,51,71,0.14)", CLEAR],
      edge: [CLEAR, "rgba(255,255,255,0.46)"],
    },
    dark: {
      fill: "rgba(3,8,18,0.19)",
      shadow: ["rgba(0,5,14,0.38)", CLEAR],
      edge: [CLEAR, "rgba(203,221,243,0.16)"],
    },
  },
  variants: {
    chrome: { lightIntensity: 28, darkIntensity: 34 },
    capsule: { lightIntensity: 30, darkIntensity: 36 },
    sheet: { lightIntensity: 64, darkIntensity: 54 },
    popover: { lightIntensity: 58, darkIntensity: 48 },
  } as const satisfies Record<GlassVariant, { lightIntensity: number; darkIntensity: number }>,
  bubbleGleam: { mine: "rgba(255,255,255,0.34)", dark: "rgba(255,255,255,0.18)", light: "rgba(255,255,255,0.92)" },
} as const;
