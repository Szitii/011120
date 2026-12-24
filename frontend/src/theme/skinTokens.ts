export type SkinId = "default" | "glacier" | "pearl" | "titanium";
export type BuiltinSkinId = SkinId;

export const SKIN_PRESET_IDS = ["default", "pearl", "glacier"] as const;
export type SkinPresetId = typeof SKIN_PRESET_IDS[number];

export const SKIN_PRESET_ANCHORS: Record<SkinId, { hue: number; tone: number }> = {
  default: { hue: 218, tone: 0.14 },
  pearl: { hue: 342, tone: 0.22 },
  glacier: { hue: 212, tone: 0.24 },
  titanium: { hue: 218, tone: 0.92 },
};

export function skinPresetState(id: SkinPresetId, _current?: SkinId, _tone?: number) {
  return { ...SKIN_PRESET_ANCHORS[id], enabled: false };
}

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
  inkSub: "#51535A",
  inkMute: "#51535A",
  border: "#EAE6DF",
  accent: "#7B90AC",
  accentFg: "#FFFFFF",
  accentSoft: "#EEF2F7",
  accentSoftFg: "#354760",
  tabActive: "#354760",
  tabInactive: "#475363",
};

/** 云雾白浅底与既有浅色玻璃共用色卡（零色偏纯中性灰白，对齐标准 iOS 亮色模式）。 */
const PEARL_UI = {
  background: ["#F5F5F7", "#F2F2F5", "#EEEEF0"] as const,
  white: "rgba(255, 255, 255, 0.84)",
  ink: "#1C1C1E",
  muted: "#6E6E73",
  iceBlue: "#C7C7CC",
  accent: "#2C2C2E",
  accentInk: "#2C2C2E",
  accentWash: "rgba(28, 28, 30, 0.07)",
  line: "rgba(0, 0, 0, 0.06)",
  highlight: "rgba(255, 255, 255, 0.90)",
  shadow: "#1C1C1E",
  sheen: ["rgba(255,255,255,0.88)", "rgba(245,245,247,0.48)", "rgba(255,255,255,0.72)"] as const,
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
    name: "云雾白",
    isDark: false,
    background: PEARL_UI.background,
    colors: {
      ...LIGHT_BASE_COLORS,
      canvas: "#F5F5F7",
      surface: "rgba(255, 255, 255, 0.84)",
      ink: PEARL_UI.ink,
      inkSub: "#636366",
      inkMute: "#68686D",
      border: "rgba(0, 0, 0, 0.06)",
      accent: "#2C2C2E",
      accentSoft: "rgba(28, 28, 30, 0.07)",
      accentSoftFg: "#2C2C2E",
      tabActive: "#2C2C2E",
      tabInactive: "#636366",
    },
    glass: {
      ...LIGHT_GLASS,
      activePillFill: "rgba(28,28,30,0.07)",
      rimStops: [
        [0, "#FFFFFF", 1], [0.30, "#F5F5F7", 0.50], [0.58, "#8E8E93", 0.22], [0.70, "#1C1C1E", 0.06], [1, "#DCDCE0", 0.52],
      ],
      dropletFill: "rgba(255,255,255,0.90)",
      tintColor: "rgba(255,255,255,0.06)",
      iconTint: "#2C2C2E",
      border: PEARL_UI.highlight,
      outerRing: "rgba(0,0,0,0.06)",
      controlGlow: [CLEAR, "rgba(142,142,147,0.40)", CLEAR],
    },
    chatBubbles: {
      humanFill: "rgba(82,85,90,0.68)",
      humanText: "#FFFFFF",
      humanBorder: "rgba(255,255,255,0.78)",
      aiFill: "rgba(249,249,250,0.64)",
      aiText: PEARL_UI.ink,
      aiBorder: "rgba(255,255,255,0.84)",
    },
    identityBadges: { avatarRing: "#FFFFFF" },
  },
  glacier: {
    id: "glacier",
    name: "雾霾蓝",
    isDark: false,
    background: ["#EFF4F8", "#E6EEF5", "#DCE7F1"],
    colors: { ...LIGHT_BASE_COLORS, border: "#D8E5ED", accent: "#3B6E8C", accentSoft: "#DBEEF7", accentSoftFg: "#0F4C5C", tabActive: "#2F5F7B" },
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
    name: "雾灰粉",
    isDark: false,
    background: ["#F7F1F3", "#F3EAED", "#EDE2E6"],
    colors: { ...LIGHT_BASE_COLORS, border: "#EFDAE0", accent: "#945C6B", accentSoft: "#F8E5EB", accentSoftFg: "#713048", tabActive: "#7D4756" },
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
    background: ["#121418", "#181B22", "#1E222A"],
    colors: {
      canvas: "#121418",
      surface: "#1C1F26",
      ink: "#F5F5F7",
      inkSub: "#9CA3AF",
      inkMute: "#B0B9CA",
      border: "#272B38",
      accent: "#7FA6C2",
      accentFg: "#0A0B10",
      accentSoft: "#222634",
      accentSoftFg: "#E2E8F0",
      tabActive: "#7FA6C2",
      tabInactive: "#94A3B8",
    },
    glass: {
      activePillFill: "rgba(212,222,238,0.20)",
      iconTint: "#E2E8F0",
      border: "rgba(255,255,255,0.22)",
      outerRing: "rgba(255,255,255,0.08)",
      rimStops: [
        [0, "#EAF1FC", 0.62], [0.34, "#AFC2DC", 0.30], [0.70, "#6E8099", 0.26], [1, "#BED2E9", 0.38],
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

const NORMAL_TEXT_RATIO = 4.5;

function luminance(hex: string) {
  const channels = [1, 3, 5].map(index => {
    const v = parseInt(hex.slice(index, index + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function readableInk(hex: string, background: number, dark: boolean) {
  const target = dark ? 255 : 0;
  const channels = [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16));
  const passes = (color: string) => {
    const ratio = (luminance(color) + 0.05) / (background + 0.05);
    return dark ? ratio >= NORMAL_TEXT_RATIO : ratio <= 1 / NORMAL_TEXT_RATIO;
  };
  if (passes(hex)) return hex;
  for (let step = 1; step <= 32; step++) {
    const color = "#" + channels.map(value =>
      Math.round(value + (target - value) * step / 32).toString(16).padStart(2, "0")).join("");
    if (passes(color)) return color;
  }
  return hex;
}

export function themePalette(skin: SkinTheme) {
  const stops = skin.background.map(luminance);
  const limiting = skin.isDark ? Math.max(...stops) : Math.min(...stops);
  const inkFor = (hex: string) => readableInk(hex, limiting, skin.isDark);
  const tokens = skin.colors;
  const neutral = skin === BUILTIN_SKINS.default;
  return {
    background: skin.background,
    white: skin.isDark || neutral ? tokens.surface : tokens.canvas,
    ink: skin.id === "default" ? PEARL_UI.ink : tokens.ink,
    muted: tokens.inkSub,
    secondaryIcon: tokens.tabInactive,
    placeholder: tokens.inkSub,
    accent: tokens.accent,
    accentInk: tokens.accentSoftFg,
    accentWash: tokens.accentSoft,
    readingSurface: skin.isDark ? tokens.surface : neutral ? "rgba(255,255,255,0.56)" : "rgba(255,255,255,0.76)",
    iceBlue: neutral ? "#B8C2D0" : skin.id === "default" ? PEARL_UI.iceBlue : tokens.accentSoft,
    line: tokens.border,
    onAccent: tokens.accentFg,
    primaryFill: skin.isDark ? skin.glass.dropletFill : tokens.accent,
    primaryBorder: skin.isDark ? "rgba(226,236,250,0.36)" : "rgba(255,255,255,0.48)",
    primaryInk: skin.isDark ? "#F5F7FA" : tokens.accentFg,
    highlight: skin.glass.border,
    shadow: skin.isDark ? "#000000" : neutral ? "#3D4654" : PEARL_UI.shadow,
    warning: inkFor(skin.isDark ? "#E5BE83" : "#8E652B"),
    warningSurface: skin.isDark ? "#3A2F20" : "#FFF6E8",
    mineInk: tokens.accentSoftFg,
    anniversaryIcon: { paper: "#F1E1CD", edge: "#AA899F", cover: "#B895AD", binding: "#755E79" },
    diaryPaper: skin.isDark ? "#1C2029" : "#FAF7F1",
    roomLightGlow: { day: "rgba(208,175,132,0.19)", night: "rgba(135,164,218,0.24)" },
    roomNight: "rgba(26,34,58,0.24)",
    danger: inkFor(skin.isDark ? "#F6A7AF" : "#B54856"),
    affection: skin.isDark ? "#F6A7AF" : "#C87D87",
    topicInk: inkFor(skin.isDark ? "#93B4D4" : BUILTIN_SKINS.glacier.colors.accent),
    topicWash: skin.isDark ? "rgba(147,180,212,0.14)" : "rgba(57,113,149,0.09)",
    onDark: "#F8FAFC",
    lightboxScrim: "rgba(12,14,18,0.92)",
    scrim: skin.isDark ? "rgba(0,0,0,0.58)" : "rgba(15,23,42,0.34)",
    sheen: skin.isDark ? ["#303645", "#232734", "#363D50"] as const : PEARL_UI.sheen,
  };
}

export type UiPalette = ReturnType<typeof themePalette>;

/** The three glows of the automatic chat background. On a light page the accent is the darkest tone there is: a glow of it is a stain. */
export function ambientGlows(ui: UiPalette, isDark: boolean): AmbientColors {
  return [isDark ? ui.accent : ui.background[2], ui.background[1], ui.background[2]];
}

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

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hue = ((h % 360) + 360) % 360;
  const sat = Math.max(0, Math.min(100, s)) / 100;
  const lig = Math.max(0, Math.min(100, l)) / 100;
  const c = (1 - Math.abs(2 * lig - 1)) * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = lig - c / 2;
  let r = 0, g = 0, b = 0;
  if (hue < 60) [r, g, b] = [c, x, 0];
  else if (hue < 120) [r, g, b] = [x, c, 0];
  else if (hue < 180) [r, g, b] = [0, c, x];
  else if (hue < 240) [r, g, b] = [0, x, c];
  else if (hue < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

export function hslToHex(h: number, s: number, l: number): string {
  const [r, g, b] = hslToRgb(h, s, l);
  return `#${[r, g, b].map(v => v.toString(16).padStart(2, "0").toUpperCase()).join("")}`;
}

export function hslToRgba(h: number, s: number, l: number, alpha: number): string {
  const [r, g, b] = hslToRgb(h, s, l);
  return `rgba(${r},${g},${b},${alpha})`;
}

/** 将色相（0–360°）钳制在低饱和莫兰迪/灰调区间：黄/绿更克制，红/紫/蓝呈灰粉/烟紫/雾霾蓝 */
export function clampMorandiSaturation(hue: number): number {
  const h = ((hue % 360) + 360) % 360;
  // 在 50°（暖黄）与 120°（灰绿）适度压低饱和度，避免发土或刺眼
  const yellowDip = Math.exp(-Math.pow((h - 52) / 36, 2)) * 8;
  const greenDip = Math.exp(-Math.pow((h - 125) / 42, 2)) * 6;
  return Math.max(12, Math.round(24 - yellowDip - greenDip));
}

/**
 * 纯函数连续液态皮肤引擎：
 * - hue: 0–360°
 * - tone: 0–1（非线性明度曲线，中点 0.5 昼夜分界：0–0.48 浅色柔雾，0.52–1.0 暮色至午夜钛黑）
 */
export function deriveDynamicSkin(hue: number, tone: number): SkinTheme {
  const h = ((hue % 360) + 360) % 360;
  const clampedTone = Math.max(0, Math.min(1, tone));
  const isDark = clampedTone >= 0.5;
  const baseSat = clampMorandiSaturation(h);

  if (!isDark) {
    const t = Math.min(1, clampedTone / 0.48);
    const bg0 = hslToHex(h, Math.round(baseSat * (0.72 + 0.36 * t)), 94.5 - 4.0 * t);
    const bg1 = hslToHex(h, Math.round(baseSat * (0.95 + 0.42 * t)), 89.5 - 5.2 * t);
    const bg2 = hslToHex(h, Math.round(baseSat * (1.10 + 0.45 * t)), 84.5 - 6.0 * t);
    const accent = hslToHex(h, Math.min(34, baseSat + 10), 36 - 4 * t);
    const accentSoft = hslToHex(h, Math.min(26, baseSat + 4), 92 - 4 * t);
    const accentSoftFg = hslToHex(h, Math.min(36, baseSat + 12), 22);
    const border = hslToHex(h, Math.round(baseSat * 0.6), 88 - 3 * t);

    return {
      id: "default",
      name: "自定义流光",
      isDark: false,
      background: [bg0, bg1, bg2],
      colors: {
        ...LIGHT_BASE_COLORS,
        surface: bg0,
        inkSub: "#41434A",
        inkMute: "#41434A",
        border,
        accent,
        accentSoft,
        accentSoftFg,
        tabActive: accentSoftFg,
      },
      glass: {
        ...LIGHT_GLASS,
        activePillFill: hslToRgba(h, baseSat + 6, 68, 0.26),
        iconTint: accentSoftFg,
        border: "rgba(255,255,255,0.96)",
        outerRing: hslToRgba(h, baseSat, 58, 0.2),
        controlGlow: [CLEAR, hslToRgba(h, baseSat + 8, 56, 0.48), CLEAR],
      },
      chatBubbles: {
        humanFill: accent,
        humanText: "#FFFFFF",
        humanBorder: "rgba(255,255,255,0.78)",
        aiFill: "rgba(255,255,255,0.44)",
        aiText: "#18181B",
        aiBorder: "rgba(255,255,255,0.84)",
      },
      identityBadges: { avatarRing: "#FFFFFF" },
    };
  }

  const t = Math.max(0, Math.min(1, (clampedTone - 0.52) / 0.48));
  const darkSat = Math.max(8, Math.round(baseSat * (0.78 - 0.25 * t)));
  const bg0 = hslToHex(h, darkSat, 13 - 8 * t);
  const bg1 = hslToHex(h, darkSat + 2, 20 - 10 * t);
  const bg2 = hslToHex(h, darkSat + 4, 27 - 11 * t);
  const accent = hslToHex(h, Math.min(28, baseSat + 4), 80 + 10 * t);
  const accentSoft = hslToHex(h, darkSat + 2, 21 - 4 * t);
  const surface = hslToHex(h, darkSat, 16 - 4 * t);
  const border = hslToHex(h, darkSat, 24 - 4 * t);

  return {
    id: "titanium",
    name: "自定义暗夜",
    isDark: true,
    background: [bg0, bg1, bg2],
    colors: {
      canvas: "#0A0B10",
      surface,
      ink: "#F5F5F7",
      inkSub: "#D4DAE4",
      inkMute: "#D4DAE4",
      border,
      accent,
      accentFg: "#0A0B10",
      accentSoft,
      accentSoftFg: "#E2E8F0",
      tabActive: accent,
      tabInactive: "#94A3B8",
    },
    glass: {
      activePillFill: hslToRgba(h, darkSat + 6, 78, 0.2),
      iconTint: "#E2E8F0",
      border: "rgba(255,255,255,0.22)",
      outerRing: "rgba(255,255,255,0.08)",
      rimStops: [
        [0, "#EAF1FC", 0.62], [0.34, "#AFC2DC", 0.30], [0.70, "#6E8099", 0.26], [1, "#BED2E9", 0.38],
      ],
      dropletFill: hslToRgba(h, darkSat + 8, 62, 0.28),
      tintColor: "rgba(21,29,41,0.10)",
      controlGlow: [CLEAR, hslToRgba(h, darkSat + 10, 68, 0.56), CLEAR],
    },
    chatBubbles: {
      humanFill: hslToRgba(h, darkSat + 6, 46, 0.24),
      humanText: "#F5F5F7",
      humanBorder: "rgba(255,255,255,0.26)",
      aiFill: "rgba(38,42,54,0.22)",
      aiText: "#F5F5F7",
      aiBorder: "rgba(255,255,255,0.18)",
    },
    identityBadges: { avatarRing: "#1E293B" },
  };
}

export const BADGE_MATERIAL = {
  light: {
    face: ["#F2EEE8", "#D8D5D1", "#E4DBCF"],
    rim: "#AAA4A1",
    ring: "rgba(86,77,74,0.23)",
    highlight: "rgba(255,255,255,0.73)",
    engraving: "#57545C",
    slot: "#EEEAE7",
    slotRim: "#BDB7B7",
  },
  dark: {
    face: ["#5D5C63", "#41424B", "#514946"],
    rim: "#252830",
    ring: "rgba(21,22,27,0.46)",
    highlight: "rgba(235,238,250,0.35)",
    engraving: "#E7E0DD",
    slot: "#23262E",
    slotRim: "#51535D",
  },
  sheen: ["rgba(255,255,255,0)", "rgba(247,249,255,0.48)", "rgba(255,255,255,0)"],
} as const;
