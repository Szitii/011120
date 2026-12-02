import AsyncStorage from "@react-native-async-storage/async-storage";
import type { AmbientColors, UiPalette } from "./skinTokens";

export type BubbleSkinId = "auto" | "rose" | "mauve" | "ice" | "taupe";
export type ChatBgId = "auto" | "rose" | "mauve" | "ice" | "taupe";

export type ChatThemePreference = {
  bubbleSkin: BubbleSkinId;
  background: ChatBgId;
};

export const BUBBLE_SKINS: ReadonlyArray<{ id: BubbleSkinId; label: string; swatch: string }> = [
  { id: "auto", label: "跟随全局皮肤", swatch: "#9EB2C8" },
  { id: "rose", label: "雾灰粉", swatch: "#CFAEB8" },
  { id: "mauve", label: "烟灰紫", swatch: "#BEB6CC" },
  { id: "ice", label: "冰雾蓝", swatch: "#AEC2D6" },
  { id: "taupe", label: "暖灰燕麦", swatch: "#C8BFB3" },
];

export const CHAT_BACKGROUNDS = [
  { id: "auto", label: "跟随全局皮肤", swatch: "#EAE5DF" },
  { id: "rose", label: "雾灰粉", swatch: "#EDE0E4" },
  { id: "mauve", label: "烟灰紫", swatch: "#E6E1EE" },
  { id: "ice", label: "冰雾蓝", swatch: "#E1EBF5" },
  { id: "taupe", label: "暖灰燕麦", swatch: "#E9E4DC" },
] as const;

const BASE64_DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function encodeBase64(svg: string): string {
  let encoded = "";
  for (let index = 0; index < svg.length; index += 3) {
    const first = svg.charCodeAt(index);
    const second = svg.charCodeAt(index + 1) || 0;
    const third = svg.charCodeAt(index + 2) || 0;
    encoded += BASE64_DIGITS.charAt(first >> 2) + BASE64_DIGITS.charAt(((first & 3) << 4) | (second >> 4));
    encoded += index + 1 < svg.length ? BASE64_DIGITS.charAt(((second & 15) << 2) | (third >> 6)) : "=";
    encoded += index + 2 < svg.length ? BASE64_DIGITS.charAt(third & 63) : "=";
  }
  return encoded;
}

export function buildRadialGlowUri(hex: string, peakOpacity: number): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" viewBox="0 0 240 240"><defs><radialGradient id="g" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="${hex}" stop-opacity="${peakOpacity}"/><stop offset="45%" stop-color="${hex}" stop-opacity="${(peakOpacity * 0.48).toFixed(2)}"/><stop offset="100%" stop-color="${hex}" stop-opacity="0"/></radialGradient></defs><rect width="240" height="240" fill="url(#g)"/></svg>`;
  return `data:image/svg+xml;base64,${encodeBase64(svg)}`;
}

const CHAT_AMBIENT: Record<
  Exclude<ChatBgId, "auto">,
  {
    light: AmbientColors;
    dark: AmbientColors;
    lightOrbs: readonly [string, string, string];
    darkOrbs: readonly [string, string, string];
  }
> = {
  rose: {
    light: ["#FAF6F7", "#F2E6EA", "#E6D4DA"],
    dark: ["#131015", "#221A22", "#312530"],
    lightOrbs: [
      buildRadialGlowUri("#D9B6C1", 0.36),
      buildRadialGlowUri("#C9BAC8", 0.30),
      buildRadialGlowUri("#E0C4CA", 0.32),
    ],
    darkOrbs: [
      buildRadialGlowUri("#6F4D5D", 0.28),
      buildRadialGlowUri("#574966", 0.24),
      buildRadialGlowUri("#7A5362", 0.22),
    ],
  },
  mauve: {
    light: ["#F6F5F9", "#EAE6F0", "#DCD6E6"],
    dark: ["#101016", "#1D1B28", "#2B283A"],
    lightOrbs: [
      buildRadialGlowUri("#C6BED8", 0.36),
      buildRadialGlowUri("#D2C6D2", 0.30),
      buildRadialGlowUri("#B8C2D6", 0.28),
    ],
    darkOrbs: [
      buildRadialGlowUri("#5B527A", 0.28),
      buildRadialGlowUri("#6A5872", 0.24),
      buildRadialGlowUri("#4B5B78", 0.22),
    ],
  },
  ice: {
    light: ["#F3F7FB", "#E4EDF6", "#D3E1F0"],
    dark: ["#0C1018", "#182232", "#263447"],
    lightOrbs: [
      buildRadialGlowUri("#B4CBE2", 0.36),
      buildRadialGlowUri("#C2CEDF", 0.30),
      buildRadialGlowUri("#B9C4DC", 0.28),
    ],
    darkOrbs: [
      buildRadialGlowUri("#426792", 0.28),
      buildRadialGlowUri("#536E96", 0.24),
      buildRadialGlowUri("#545B8C", 0.22),
    ],
  },
  taupe: {
    light: ["#F7F5F2", "#ECE8E1", "#DFD9CE"],
    dark: ["#121110", "#211E1B", "#302C27"],
    lightOrbs: [
      buildRadialGlowUri("#CEC5B8", 0.34),
      buildRadialGlowUri("#C2C6CA", 0.28),
      buildRadialGlowUri("#D4C8BF", 0.30),
    ],
    darkOrbs: [
      buildRadialGlowUri("#6B6156", 0.26),
      buildRadialGlowUri("#595E66", 0.22),
      buildRadialGlowUri("#70625B", 0.22),
    ],
  },
};

export function resolveChatThemeStyles(pref: ChatThemePreference, ui: UiPalette, isDark: boolean) {
  const bgEntry = pref.background === "auto" ? CHAT_AMBIENT.ice : CHAT_AMBIENT[pref.background];
  const bg = pref.background === "auto" ? ui.background : bgEntry[isDark ? "dark" : "light"];
  const orbs = pref.background === "auto"
    ? ([
        buildRadialGlowUri(ui.accent, isDark ? 0.24 : 0.22),
        buildRadialGlowUri(ui.background[1], isDark ? 0.26 : 0.34),
        buildRadialGlowUri(ui.background[2], isDark ? 0.22 : 0.30),
      ] as const)
    : bgEntry[isDark ? "darkOrbs" : "lightOrbs"];
  const otherGlassBg = isDark ? "rgba(38, 42, 54, 0.18)" : "rgba(255, 255, 255, 0.38)";
  const otherGlassBorder = isDark ? "rgba(255, 255, 255, 0.20)" : "rgba(255, 255, 255, 0.86)";

  if (pref.bubbleSkin === "auto") {
    return {
      background: bg,
      orbs,
      mineBg: isDark ? "rgba(96, 120, 148, 0.24)" : ui.accentWash,
      mineBorder: isDark ? "rgba(210, 228, 248, 0.28)" : "rgba(255, 255, 255, 0.82)",
      mineText: isDark ? "#F5F5F7" : ui.accentInk,
      otherBg: otherGlassBg,
      otherBorder: otherGlassBorder,
    };
  }

  if (pref.bubbleSkin === "rose") {
    return {
      background: bg,
      orbs,
      mineBg: isDark ? "rgba(156, 112, 128, 0.22)" : "rgba(196, 152, 166, 0.42)",
      mineBorder: isDark ? "rgba(248, 224, 232, 0.28)" : "rgba(255, 255, 255, 0.80)",
      mineText: isDark ? "#FAF5F7" : "#2D2126",
      otherBg: otherGlassBg,
      otherBorder: otherGlassBorder,
    };
  }
  if (pref.bubbleSkin === "mauve") {
    return {
      background: bg,
      orbs,
      mineBg: isDark ? "rgba(128, 118, 156, 0.22)" : "rgba(174, 162, 196, 0.42)",
      mineBorder: isDark ? "rgba(232, 226, 248, 0.28)" : "rgba(255, 255, 255, 0.80)",
      mineText: isDark ? "#F6F5FA" : "#242030",
      otherBg: otherGlassBg,
      otherBorder: otherGlassBorder,
    };
  }
  if (pref.bubbleSkin === "taupe") {
    return {
      background: bg,
      orbs,
      mineBg: isDark ? "rgba(134, 126, 116, 0.22)" : "rgba(194, 184, 170, 0.42)",
      mineBorder: isDark ? "rgba(242, 238, 232, 0.26)" : "rgba(255, 255, 255, 0.80)",
      mineText: isDark ? "#F5F3F0" : "#2B2825",
      otherBg: otherGlassBg,
      otherBorder: otherGlassBorder,
    };
  }
  return {
    background: bg,
    orbs,
    mineBg: isDark ? "rgba(96, 120, 148, 0.22)" : "rgba(152, 176, 202, 0.42)",
    mineBorder: isDark ? "rgba(210, 228, 248, 0.28)" : "rgba(255, 255, 255, 0.82)",
    mineText: isDark ? ui.mineInk : "#1E293B",
    otherBg: otherGlassBg,
    otherBorder: otherGlassBorder,
  };
}

const storageKey = (ownerId: string, chatId: string) => `companion:chat-theme:v2:${JSON.stringify([ownerId, chatId])}`;

function normalizeSkinId(value?: string): BubbleSkinId {
  if (value === "auto" || value === "rose" || value === "mauve" || value === "ice" || value === "taupe") return value;
  if (value === "cream") return "taupe";
  return "auto";
}

function normalizeBgId(value?: string): ChatBgId {
  if (value === "auto" || value === "rose" || value === "mauve" || value === "ice" || value === "taupe") return value;
  if (value === "linen") return "taupe";
  if (value === "cloud") return "ice";
  if (value === "pearl") return "rose";
  return "auto";
}

export async function loadChatTheme(ownerId: string, chatId: string): Promise<ChatThemePreference> {
  try {
    const raw = await AsyncStorage.getItem(storageKey(ownerId, chatId));
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ChatThemePreference>;
      return {
        bubbleSkin: normalizeSkinId(parsed.bubbleSkin),
        background: normalizeBgId(parsed.background),
      };
    }
  } catch {
    // fallback to default
  }
  return { bubbleSkin: "auto", background: "auto" };
}

export async function saveChatTheme(ownerId: string, chatId: string, pref: ChatThemePreference): Promise<void> {
  try {
    await AsyncStorage.setItem(storageKey(ownerId, chatId), JSON.stringify(pref));
  } catch {
    // ignore storage errors
  }
}
