import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform, useColorScheme, useWindowDimensions, type TextStyle } from "react-native";
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { BUILTIN_SKINS, SKIN_PRESET_ANCHORS, SKIN_PRESET_IDS, deriveDynamicSkin, skinPresetState, themePalette, type SkinId, type SkinPresetId, type SkinTheme, type UiPalette } from "./skinTokens";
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
  skinHydrated: boolean;
  ui: UiPalette;
  availableSkins: readonly SkinTheme[];
  skinPreference: SkinPreference;
  selectedPreset?: SkinPresetId;
  setSkinById: (id: SkinPresetId | "system") => void;
  skinHue: number;
  skinTone: number;
  isDynamicSkin: boolean;
  setDynamicSkin: (hue: number, tone: number, persist?: boolean) => void;
}

const SkinContext = createContext<SkinContextValue | null>(null);
const availableSkins = SKIN_PRESET_IDS.map(id => BUILTIN_SKINS[id]);

export function SkinProvider({ children }: { children: React.ReactNode }) {
  const [skinHydrated, setSkinHydrated] = useState(false);
  const [skinPreference, setSkinPreference] = useState<SkinPreference>("default");
  const [hasSavedPreference, setHasSavedPreference] = useState(false);
  const [dynamicState, setDynamicState] = useState<{ hue: number; tone: number; enabled: boolean }>({
    ...SKIN_PRESET_ANCHORS.default,
    enabled: false,
  });
  const colorScheme = useColorScheme();
  const skinId = skinPreference === "system" ? (colorScheme === "dark" ? "titanium" : "default") : skinPreference;
  const { hue: skinHue, tone: skinTone } = dynamicState.enabled ? dynamicState : SKIN_PRESET_ANCHORS[skinId];
  const [textSize, setTextSizeValue] = useState<TextSize>("system");
  const textSelected = useRef(false);
  const selected = useRef(false);
  const writes = useRef(Promise.resolve());
  useEffect(() => {
    let current = true;
    void Promise.allSettled([AsyncStorage.getItem(skinStorage), AsyncStorage.getItem(dynamicSkinStorage)]).then(([stored, custom]) => {
      if (!current) return;
      if (!selected.current) {
        const value = stored?.status === "fulfilled" ? stored.value : null;
        const hasPreference = Boolean(value && (value === "system" || Object.hasOwn(BUILTIN_SKINS, value)));
        const pref = hasPreference ? value as SkinPreference : "default";
        setHasSavedPreference(hasPreference);
        const resolved = pref === "system" ? (colorScheme === "dark" ? "titanium" : "default") : pref;
        let next = { ...SKIN_PRESET_ANCHORS[resolved], enabled: false };
        if (custom?.status === "fulfilled" && custom.value) {
          try {
            const parsed = JSON.parse(custom.value) as { hue?: number; tone?: number; enabled?: boolean } | null;
            const isStaleDefaultAnchor =
              resolved === "default"
              && parsed?.hue === SKIN_PRESET_ANCHORS.default.hue
              && typeof parsed?.tone === "number"
              && parsed.tone < 0.5;
            if (parsed?.enabled === true && !isStaleDefaultAnchor
              && typeof parsed.hue === "number" && Number.isFinite(parsed.hue)
              && typeof parsed.tone === "number" && Number.isFinite(parsed.tone)) {
              next = { hue: parsed.hue, tone: parsed.tone, enabled: true };
            }
          } catch {
            // Retain the selected preset if the stored custom appearance cannot be read.
          }
        }
        setSkinPreference(pref);
        setDynamicState(next);
      }
      setSkinHydrated(true);
    });
    void AsyncStorage.getItem(textSizeStorage).then(value => {
      if (current && !textSelected.current && value && Object.hasOwn(TEXT_SIZES, value)) setTextSizeValue(value as TextSize);
    }).catch(() => undefined);
    return () => { current = false; };
  }, [colorScheme]);
  const setSkinById = useCallback((id: SkinPresetId | "system") => {
    selected.current = true;
    setSkinPreference(id);
    setHasSavedPreference(true);
    const rawNext = id === "system"
      ? { ...SKIN_PRESET_ANCHORS[colorScheme === "dark" ? "titanium" : "default"], enabled: false }
      : skinPresetState(id, skinId, skinTone);
    const next = id === "default" && rawNext.tone < 0.5
      ? { ...SKIN_PRESET_ANCHORS.default, enabled: false }
      : rawNext;
    setDynamicState(next);
    writes.current = writes.current
      .then(() => AsyncStorage.setItem(skinStorage, id))
      .then(() => AsyncStorage.setItem(dynamicSkinStorage, JSON.stringify(next)))
      .catch(() => undefined);
  }, [colorScheme, skinId, skinTone]);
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
  const selectedPreset = hasSavedPreference && skinPreference !== "system" && skinPreference !== "titanium"
    ? skinPreference : undefined;
  const value = useMemo<SkinContextValue>(() => ({
    skin: activeSkin, skinHydrated,
    ui: themePalette(activeSkin),
    availableSkins, textSize, setTextSize,
    fontScaleFactor, typography,
    skinPreference, selectedPreset, setSkinById,
    skinHue,
    skinTone,
    isDynamicSkin: dynamicState.enabled,
    setDynamicSkin,
  }), [activeSkin, skinHydrated, textSize, setTextSize, fontScaleFactor, typography, skinPreference, selectedPreset, setSkinById, skinHue, skinTone, dynamicState.enabled, setDynamicSkin]);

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
