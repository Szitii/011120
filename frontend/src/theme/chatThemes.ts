import AsyncStorage from "@react-native-async-storage/async-storage";
import type { AmbientColors, UiPalette } from "./skinTokens";

export type BubbleSkinId = "default" | "cream" | "mist";
export type ChatBgId = "pearl" | "linen" | "cloud";

export type ChatThemePreference = {
  bubbleSkin: BubbleSkinId;
  background: ChatBgId;
};

export const BUBBLE_SKINS: ReadonlyArray<{ id: BubbleSkinId; label: string }> = [
  { id: "default", label: "冰雾蓝" },
  { id: "cream", label: "奶杏白" },
  { id: "mist", label: "雾霭蓝" },
];

export const CHAT_BACKGROUNDS = [
  { id: "pearl", label: "暖珍珠" },
  { id: "linen", label: "暖米纸" },
  { id: "cloud", label: "冰云灰" },
] as const;

const CHAT_AMBIENT: Record<Exclude<ChatBgId, "pearl">, { light: AmbientColors; dark: AmbientColors }> = {
  linen: { light: ["#FCF8F1", "#F5EEE2", "#EBE1D3"], dark: ["#101018", "#22212B", "#34313A"] },
  cloud: { light: ["#F8FAFC", "#EDF2F7", "#E1E9F2"], dark: ["#0C1018", "#192333", "#29374A"] },
};

export function resolveChatThemeStyles(pref: ChatThemePreference, ui: UiPalette, isDark: boolean) {
  const bg = pref.background === "pearl" ? ui.background : CHAT_AMBIENT[pref.background][isDark ? "dark" : "light"];
  if (pref.bubbleSkin === "cream") {
    return {
      background: bg,
      mineBg: "#E9DFD3",
      mineBorder: "#DDD0C0",
      mineText: "#2F2B27",
      otherBg: ui.white,
      otherBorder: ui.line,
    };
  }
  if (pref.bubbleSkin === "mist") {
    return {
      background: bg,
      mineBg: ui.accent,
      mineBorder: ui.accent,
      mineText: ui.onAccent,
      otherBg: ui.white,
      otherBorder: ui.line,
    };
  }
  return {
    background: bg,
    mineBg: ui.iceBlue,
    mineBorder: ui.highlight,
    mineText: ui.mineInk,
    otherBg: ui.white,
    otherBorder: ui.line,
  };
}

const storageKey = (ownerId: string, chatId: string) => `companion:chat-theme:v2:${JSON.stringify([ownerId, chatId])}`;

export async function loadChatTheme(ownerId: string, chatId: string): Promise<ChatThemePreference> {
  try {
    const raw = await AsyncStorage.getItem(storageKey(ownerId, chatId));
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ChatThemePreference>;
      return {
        bubbleSkin: parsed.bubbleSkin === "cream" || parsed.bubbleSkin === "mist" ? parsed.bubbleSkin : "default",
        background: parsed.background === "linen" || parsed.background === "cloud" ? parsed.background : "pearl",
      };
    }
  } catch {
    // fallback to default
  }
  return { bubbleSkin: "default", background: "pearl" };
}

export async function saveChatTheme(ownerId: string, chatId: string, pref: ChatThemePreference): Promise<void> {
  try {
    await AsyncStorage.setItem(storageKey(ownerId, chatId), JSON.stringify(pref));
  } catch {
    // ignore storage errors
  }
}
