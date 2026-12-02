import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform, useColorScheme, useWindowDimensions, type TextStyle } from "react-native";
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { BUILTIN_SKINS, SKIN_PRESET_ANCHORS, deriveDynamicSkin, themePalette, type SkinId, type SkinTheme, type UiPalette } from "./skinTokens";
import { EDITORIAL_TYPOGRAPHY, TYPOGRAPHY, scaleTextStyle } from "./typographyTokens";

export const TEXT_SIZES = { system: "跟随系统", standard: "标准", large: "大", extra: "特大" } as const;
type TextSize = keyof typeof TEXT_SIZES;
const textSizeStorage = "companion:text-size:v1";
const skinStorage = "companion:appearance:v1";
const dynamicSkinStorage = "companion:appearance-dynamic:v1";
const fontMagnification = { standard: 1, large: 1.15, extra: 1.3 };
type SkinPreference = SkinId | "system";

interface SkinContextValue {
  textSize: TextSize;
  setTextSize: (size: TextSize) => void;
  fontScaleFactor: number;
  typography: typeof TYPOGRAPHY & Omit<typeof EDITORIAL_TYPOGRAPHY, "diaryDate" | "magazineTitle"> & { diaryDate: TextStyle; magazineTitle: TextStyle };
  skin: SkinTheme;
  ui: UiPalette;
  availableSkins: readonly SkinTheme[];
  skinPreference: SkinPreference;
  setSkinById: (id: SkinPreference) => void;
  skinHue: number;
  skinTone: number;
  isDynamicSkin: boolean;
  setDynamicSkin: (hue: number, tone: number, persist?: boolean) => void;
}

const SkinContext = createContext<SkinContextValue | null>(null);
const availableSkins = Object.values(BUILTIN_SKINS);

export function SkinProvider({ children }: { children: React.ReactNode }) {
  const [skinPreference, setSkinPreference] = useState<SkinPreference>("default");
  const [dynamicState, setDynamicState] = useState<{ hue: number; tone: number; enabled: boolean }>({
    ...SKIN_PRESET_ANCHORS.default,
    enabled: false,
  });
  const colorScheme = useColorScheme();
  const skinId = skinPreference === "system" ? (colorScheme === "dark" ? "titanium" : "default") : skinPreference;
  const [textSize, setTextSizeValue] = useState<TextSize>("system");
  const textSelected = useRef(false);
  const selected = useRef(false);
  const writes = useRef(Promise.resolve());
  useEffect(() => {
    let current = true;
    void AsyncStorage.getItem(skinStorage).then(value => {
      if (current && !selected.current && value && (value === "system" || Object.hasOwn(BUILTIN_SKINS, value))) {
        const pref = value as SkinPreference;
        setSkinPreference(pref);
        const anchor = SKIN_PRESET_ANCHORS[pref === "system" ? (colorScheme === "dark" ? "titanium" : "default") : pref];
        setDynamicState(prev => prev.enabled ? prev : { ...anchor, enabled: false });
      }
    }).catch(() => undefined);
    void AsyncStorage.getItem(dynamicSkinStorage).then(raw => {
      if (!current || selected.current || !raw) return;
      try {
        const parsed = JSON.parse(raw) as { hue?: number; tone?: number; enabled?: boolean };
        if (typeof parsed.hue === "number" && typeof parsed.tone === "number" && parsed.enabled === true) {
          setDynamicState({ hue: parsed.hue, tone: parsed.tone, enabled: true });
        }
      } catch {
        // ignore invalid stored dynamic skin
      }
    }).catch(() => undefined);
    void AsyncStorage.getItem(textSizeStorage).then(value => {
      if (current && !textSelected.current && value && Object.hasOwn(TEXT_SIZES, value)) setTextSizeValue(value as TextSize);
    }).catch(() => undefined);
    return () => { current = false; };
  }, [colorScheme]);
  const setSkinById = useCallback((id: SkinPreference) => {
    selected.current = true;
    setSkinPreference(id);
    const resolved = id === "system" ? (colorScheme === "dark" ? "titanium" : "default") : id;
    const anchor = SKIN_PRESET_ANCHORS[resolved];
    setDynamicState({ ...anchor, enabled: false });
    writes.current = writes.current
      .then(() => AsyncStorage.setItem(skinStorage, id))
      .then(() => AsyncStorage.setItem(dynamicSkinStorage, JSON.stringify({ ...anchor, enabled: false })))
      .catch(() => undefined);
  }, [colorScheme]);
  const setDynamicSkin = useCallback((hue: number, tone: number, persist = true) => {
    selected.current = true;
    const next = { hue, tone, enabled: true };
    setDynamicState(next);
    if (persist) {
      writes.current = writes.current
        .then(() => AsyncStorage.setItem(dynamicSkinStorage, JSON.stringify(next)))
        .catch(() => undefined);
    }
  }, []);
  const setTextSize = useCallback((size: TextSize) => {
    textSelected.current = true;
    setTextSizeValue(size);
    writes.current = writes.current.then(() => AsyncStorage.setItem(textSizeStorage, size)).catch(() => undefined);
  }, []);
  const { fontScale } = useWindowDimensions();
  const fontScaleFactor = textSize === "system" ? 1 : fontMagnification[textSize] / (fontScale || 1);
  const typography = useMemo(() => ({
    display: scaleTextStyle(TYPOGRAPHY.display, fontScaleFactor),
    title: scaleTextStyle(TYPOGRAPHY.title, fontScaleFactor),
    body: scaleTextStyle(TYPOGRAPHY.body, fontScaleFactor),
    caption: scaleTextStyle(TYPOGRAPHY.caption, fontScaleFactor),
    micro: scaleTextStyle(TYPOGRAPHY.micro, fontScaleFactor),
    diaryDate: scaleTextStyle({ ...EDITORIAL_TYPOGRAPHY.diaryDate, fontFamily: Platform.OS === "android" ? "serif" : EDITORIAL_TYPOGRAPHY.diaryDate.fontFamily }, fontScaleFactor),
    diaryBody: scaleTextStyle(EDITORIAL_TYPOGRAPHY.diaryBody, fontScaleFactor),
    magazineTitle: scaleTextStyle({ ...EDITORIAL_TYPOGRAPHY.magazineTitle, fontFamily: Platform.OS === "android" ? "serif" : EDITORIAL_TYPOGRAPHY.magazineTitle.fontFamily }, fontScaleFactor),
  }), [fontScaleFactor]);
  const activeSkin = useMemo(
    () => (dynamicState.enabled ? deriveDynamicSkin(dynamicState.hue, dynamicState.tone) : BUILTIN_SKINS[skinId]),
    [dynamicState, skinId],
  );
  const value = useMemo<SkinContextValue>(() => ({
    skin: activeSkin,
    ui: themePalette(activeSkin),
    availableSkins, textSize, setTextSize,
    fontScaleFactor, typography,
    skinPreference, setSkinById,
    skinHue: dynamicState.hue,
    skinTone: dynamicState.tone,
    isDynamicSkin: dynamicState.enabled,
    setDynamicSkin,
  }), [activeSkin, textSize, setTextSize, fontScaleFactor, typography, skinPreference, setSkinById, dynamicState.hue, dynamicState.tone, dynamicState.enabled, setDynamicSkin]);

  return <SkinContext.Provider value={value}>{children}</SkinContext.Provider>;
}

export function useSkin(): SkinContextValue {
  const ctx = useContext(SkinContext);
  if (!ctx) throw new Error("useSkin() must be used inside <SkinProvider>.");
  return ctx;
}

export function useThemedStyles<T extends Record<string, object>>(factory: (ui: UiPalette) => T): T {
  const { ui, textSize } = useSkin();
  const { fontScale } = useWindowDimensions();
  const scale = textSize === "system" ? 1 : fontMagnification[textSize] / (fontScale || 1);
  return useMemo(() => {
    const styles = factory(ui);
    if (scale === 1) return styles;
    // Native text applies the system factor after these base styles.
    return Object.fromEntries(Object.entries(styles).map(([name, style]) => {
      if (!("fontSize" in style) || typeof style.fontSize !== "number") return [name, style];
      return [name, { ...style, fontSize: style.fontSize * scale,
        ...("lineHeight" in style && typeof style.lineHeight === "number" ? { lineHeight: style.lineHeight * scale } : {}) }];
    })) as T;
  }, [factory, ui, scale]);
}
