import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Animated, PanResponder, Platform, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { LinearGradient } from "expo-linear-gradient";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { NeumorphicWell } from "../components/NeumorphicWell";
import { PressableScale } from "../components/PressableScale";
import { useSkin } from "../theme/SkinProvider";
import {
  BUILTIN_SKINS,
  SKIN_PRESET_ANCHORS,
  SKIN_PRESET_IDS,
  clampMorandiSaturation,
  hslToHex,
} from "../theme/skinTokens";
import { RADIUS } from "../theme/layoutTokens";
import { MOTION_SPRING, useReducedMotion } from "../theme/motionTokens";
import { hapticImpactLight, hapticSelection } from "../utils/haptics";

const TRACK_HEIGHT = 20;
const THUMB_SIZE = 30;
/**
 * 苹果级“放大镜水珠滑杆”连续液态调色器：
 * - 上方 3 颗精选预设微玻璃色球（点击时下方滑杆玻璃珠弹簧滑至对应锚点）；
 * - 下方两根 NeumorphicWell 微凹轨道（莫兰迪低饱和光谱 + 0.5 昼夜分界明度轨）；
 * - 按住拖动时玻璃水珠轻幅浮起放大、实时折射当前位置色彩并驱动全站无缝换肤。
 */
export function LiquidColorSliders() {
  const {
    skin,
    ui,
    skinPreference,
    setSkinById,
    skinHue,
    skinTone,
    isDynamicSkin,
    setDynamicSkin,
  } = useSkin();
  const reducedMotion = useReducedMotion();
  const glassTint = skin.isDark ? "dark" : "light";
  const followsSystem = !isDynamicSkin && skinPreference === "system";

  const [trackWidth, setTrackWidth] = useState(240);
  const usableWidth = Math.max(1, trackWidth - THUMB_SIZE);

  const hueAnim = useRef(new Animated.Value(skinHue / 360)).current;
  const toneAnim = useRef(new Animated.Value(skinTone)).current;
  const hueLift = useRef(new Animated.Value(1)).current;
  const toneLift = useRef(new Animated.Value(1)).current;
  const sunMoonAnim = useRef(new Animated.Value(skin.isDark ? 1 : 0)).current;

  const draggingHue = useRef(false);
  const draggingTone = useRef(false);
  const liveHue = useRef(skinHue);
  const liveTone = useRef(skinTone);
  const lastHueTick = useRef(Math.round(skinHue / 15));
  const lastToneTick = useRef(Math.round(skinTone / 0.06));
  const lastIsDark = useRef(skinTone >= 0.5);

  useEffect(() => {
    liveHue.current = skinHue;
    liveTone.current = skinTone;
    if (!draggingHue.current) {
      if (reducedMotion) hueAnim.setValue(skinHue / 360);
      else Animated.spring(hueAnim, { toValue: skinHue / 360, ...MOTION_SPRING.snappy, useNativeDriver: Platform.OS !== "web" }).start();
    }
    if (!draggingTone.current) {
      if (reducedMotion) toneAnim.setValue(skinTone);
      else Animated.spring(toneAnim, { toValue: skinTone, ...MOTION_SPRING.snappy, useNativeDriver: Platform.OS !== "web" }).start();
    }
  }, [hueAnim, reducedMotion, skinHue, skinTone, toneAnim]);

  useEffect(() => {
    if (reducedMotion) {
      sunMoonAnim.setValue(skin.isDark ? 1 : 0);
      return;
    }
    Animated.spring(sunMoonAnim, {
      toValue: skin.isDark ? 1 : 0,
      ...MOTION_SPRING.snappy,
      useNativeDriver: Platform.OS !== "web",
    }).start();
  }, [reducedMotion, skin.isDark, sunMoonAnim]);

  const spectrumColors = useMemo(
    () =>
      [0, 60, 120, 180, 240, 300, 360].map(h =>
        hslToHex(h, clampMorandiSaturation(h) + 10, skin.isDark ? 56 : 72),
      ) as [string, string, ...string[]],
    [skin.isDark],
  );

  const toneTrackColors = useMemo(() => {
    const s = clampMorandiSaturation(skinHue);
    return [
      hslToHex(skinHue, Math.round(s * 0.75), 91),
      hslToHex(skinHue, Math.round(s * 0.9), 76),
      hslToHex(skinHue, Math.round(s * 0.8), 48),
      hslToHex(skinHue, Math.round(s * 0.7), 24),
      hslToHex(skinHue, Math.round(s * 0.55), 11),
    ] as const;
  }, [skinHue]);

  const thumbContrastStyle = useMemo(
    () => ({
      borderWidth: 0.5,
      borderColor: skin.isDark ? "rgba(255,255,255,0.42)" : "rgba(255,255,255,0.92)",
      shadowColor: ui.shadow,
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: skin.isDark ? 0.36 : 0.16,
      shadowRadius: 5,
      elevation: 3,
    }),
    [skin.isDark],
  );

  const setThumbLift = useCallback(
    (anim: Animated.Value, active: boolean) => {
      if (reducedMotion) return;
      Animated.spring(anim, {
        toValue: active ? 1.18 : 1,
        ...MOTION_SPRING.snappy,
        useNativeDriver: Platform.OS !== "web",
      }).start();
    },
    [reducedMotion],
  );

  const hueRatioRef = useRef(skinHue / 360);
  const toneRatioRef = useRef(skinTone);

  const hueResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (e) => {
          draggingHue.current = true;
          setThumbLift(hueLift, true);
          const ratio = Math.max(0, Math.min(1, (e.nativeEvent.locationX - THUMB_SIZE / 2) / usableWidth));
          hueRatioRef.current = ratio;
          hueAnim.setValue(ratio);
          liveHue.current = Math.round(ratio * 360);
        },
        onPanResponderMove: (_e, g) => {
          const baseX = hueRatioRef.current * usableWidth;
          const ratio = Math.max(0, Math.min(1, (baseX + g.dx) / usableWidth));
          hueAnim.setValue(ratio);
          const prevHue = liveHue.current;
          const nextHue = Math.round(ratio * 360);
          liveHue.current = nextHue;
          const crossedPresetAnchor = SKIN_PRESET_IDS.some(id => {
            const anchorHue = SKIN_PRESET_ANCHORS[id].hue;
            return (prevHue < anchorHue && nextHue >= anchorHue) || (prevHue > anchorHue && nextHue <= anchorHue);
          });
          const tick = Math.round(nextHue / 15);
          if (crossedPresetAnchor || tick !== lastHueTick.current) {
            lastHueTick.current = tick;
            hapticSelection();
          }
        },
        onPanResponderRelease: (_e, g) => {
          draggingHue.current = false;
          setThumbLift(hueLift, false);
          const baseX = hueRatioRef.current * usableWidth;
          const ratio = Math.max(0, Math.min(1, (baseX + g.dx) / usableWidth));
          const nextHue = Math.round(ratio * 360);
          liveHue.current = nextHue;
          setDynamicSkin(nextHue, liveTone.current, true);
        },
        onPanResponderTerminate: () => {
          draggingHue.current = false;
          setThumbLift(hueLift, false);
          setDynamicSkin(liveHue.current, liveTone.current, true);
        },
      }),
    [hueAnim, hueLift, setDynamicSkin, setThumbLift, usableWidth],
  );

  const toneResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (e) => {
          draggingTone.current = true;
          setThumbLift(toneLift, true);
          const ratio = Math.max(0, Math.min(1, (e.nativeEvent.locationX - THUMB_SIZE / 2) / usableWidth));
          toneRatioRef.current = ratio;
          toneAnim.setValue(ratio);
          liveTone.current = ratio;
          lastIsDark.current = ratio >= 0.5;
        },
        onPanResponderMove: (_e, g) => {
          const baseX = toneRatioRef.current * usableWidth;
          let ratio = Math.max(0, Math.min(1, (baseX + g.dx) / usableWidth));
          // 中点 0.5 轻微磁吸停顿感
          if (Math.abs(ratio - 0.5) < 0.015) ratio = 0.5;
          toneAnim.setValue(ratio);
          liveTone.current = ratio;
          const darkNow = ratio >= 0.5;
          if (darkNow !== lastIsDark.current) {
            lastIsDark.current = darkNow;
            hapticImpactLight();
          } else {
            const tick = Math.round(ratio / 0.06);
            if (tick !== lastToneTick.current) {
              lastToneTick.current = tick;
              hapticSelection();
            }
          }
        },
        onPanResponderRelease: (_e, g) => {
          draggingTone.current = false;
          setThumbLift(toneLift, false);
          const baseX = toneRatioRef.current * usableWidth;
          let ratio = Math.max(0, Math.min(1, (baseX + g.dx) / usableWidth));
          if (Math.abs(ratio - 0.5) < 0.015) ratio = 0.5;
          liveTone.current = ratio;
          setDynamicSkin(liveHue.current, ratio, true);
        },
        onPanResponderTerminate: () => {
          draggingTone.current = false;
          setThumbLift(toneLift, false);
          setDynamicSkin(liveHue.current, liveTone.current, true);
        },
      }),
    [setDynamicSkin, setThumbLift, toneAnim, toneLift, usableWidth],
  );

  const hueSwatch = hslToHex(skinHue, clampMorandiSaturation(skinHue) + 8, skin.isDark ? 62 : 70);
  const toneSwatch = skin.background[1];

  return (
    <View style={styles.container}>
      <View style={styles.presetHeaderRow}>
        <Text style={[styles.subLabel, { color: ui.muted }]}>精选预设</Text>
        <PressableScale
          haptic="selection"
          accessibilityRole="radio"
          accessibilityLabel="配色跟随系统"
          aria-checked={followsSystem}
          onPress={() => setSkinById("system")}
          style={styles.systemPillWrap}
          contentStyle={[
            styles.systemPill,
            {
              borderColor: followsSystem ? ui.primaryBorder : ui.line,
              backgroundColor: followsSystem ? ui.primaryFill : "transparent",
            },
          ]}
        >
          <Text style={[styles.systemPillText, { color: followsSystem ? ui.primaryInk : ui.muted }]}>
            跟随系统
          </Text>
        </PressableScale>
      </View>

      <View style={styles.orbRow}>
        {SKIN_PRESET_IDS.map(id => {
          const preset = BUILTIN_SKINS[id];
          const active = !isDynamicSkin && skinPreference === id && skinHue === SKIN_PRESET_ANCHORS[id].hue;
          return (
            <PresetOrbItem
              key={id}
              preset={preset}
              active={active}
              isDark={skin.isDark}
              accent={ui.accent}
              ink={ui.ink}
              muted={ui.muted}
              reducedMotion={reducedMotion}
              onSelect={() => setSkinById(id)}
            />
          );
        })}
      </View>

      <View
        style={styles.sliderSection}
        onLayout={({ nativeEvent }) => setTrackWidth(nativeEvent.layout.width)}
      >
        <View style={styles.sliderLabelRow}>
          <Ionicons name="color-palette-outline" size={14} color={ui.accentInk} />
          <Text style={[styles.subLabel, { color: ui.muted }]}>色相</Text>
        </View>
        <View style={styles.trackWrap} {...hueResponder.panHandlers}>
          <NeumorphicWell borderRadius={RADIUS.pill} style={styles.trackWell}>
            <LinearGradient
              colors={spectrumColors}
              start={{ x: 0, y: 0.5 }}
              end={{ x: 1, y: 0.5 }}
              style={[StyleSheet.absoluteFill, { borderRadius: RADIUS.pill, opacity: 0.85 }]}
            />
          </NeumorphicWell>
          <Animated.View
            pointerEvents="none"
            style={[
              styles.thumbWrap,
              thumbContrastStyle,
              {
                transform: [
                  { translateX: hueAnim.interpolate({ inputRange: [0, 1], outputRange: [0, usableWidth] }) },
                  { scale: hueLift },
                ],
              },
            ]}
          >
            <LiquidGlassSurface glass tint={glassTint} variant="capsule" borderRadius={THUMB_SIZE / 2} style={StyleSheet.absoluteFill} />
            <View style={[
              styles.thumbRefractDot,
              {
                backgroundColor: hueSwatch,
                borderColor: skin.isDark ? "rgba(255,255,255,0.38)" : "rgba(255,255,255,0.82)",
              },
            ]} />
          </Animated.View>
        </View>

        <View style={[styles.sliderLabelRow, { marginTop: 6 }]}>
          <Animated.View
            style={{
              transform: [
                { rotate: sunMoonAnim.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "45deg"] }) },
              ],
            }}
          >
            <Ionicons name={skin.isDark ? "moon-outline" : "sunny-outline"} size={14} color={ui.accentInk} />
          </Animated.View>
          <Text style={[styles.subLabel, { color: ui.muted }]}>
            {skin.isDark ? "昼夜明度 · 暗夜" : "昼夜明度 · 浅昼"}
          </Text>
        </View>
        <View style={styles.trackWrap} {...toneResponder.panHandlers}>
          <NeumorphicWell borderRadius={RADIUS.pill} style={styles.trackWell}>
            <LinearGradient
              colors={toneTrackColors}
              start={{ x: 0, y: 0.5 }}
              end={{ x: 1, y: 0.5 }}
              style={[StyleSheet.absoluteFill, { borderRadius: RADIUS.pill, opacity: 0.92 }]}
            />
            <View style={[
              styles.midpointTick,
              { backgroundColor: skin.isDark ? "rgba(255,255,255,0.42)" : "rgba(255,255,255,0.72)" },
            ]} />
          </NeumorphicWell>
          <Animated.View
            pointerEvents="none"
            style={[
              styles.thumbWrap,
              thumbContrastStyle,
              {
                transform: [
                  { translateX: toneAnim.interpolate({ inputRange: [0, 1], outputRange: [0, usableWidth] }) },
                  { scale: toneLift },
                ],
              },
            ]}
          >
            <LiquidGlassSurface glass tint={glassTint} variant="capsule" borderRadius={THUMB_SIZE / 2} style={StyleSheet.absoluteFill} />
            <View style={[
              styles.thumbRefractDot,
              {
                backgroundColor: toneSwatch,
                borderColor: skin.isDark ? "rgba(255,255,255,0.38)" : "rgba(255,255,255,0.82)",
              },
            ]} />
          </Animated.View>
        </View>
      </View>
    </View>
  );
}

function PresetOrbItem({
  preset,
  active,
  isDark,
  accent,
  ink,
  muted,
  reducedMotion,
  onSelect,
}: {
  preset: (typeof BUILTIN_SKINS)[keyof typeof BUILTIN_SKINS];
  active: boolean;
  isDark: boolean;
  accent: string;
  ink: string;
  muted: string;
  reducedMotion: boolean;
  onSelect: () => void;
}) {
  const ringScale = useRef(new Animated.Value(1)).current;
  const prevActive = useRef(active);

  useEffect(() => {
    if (active && !prevActive.current && !reducedMotion) {
      const native = Platform.OS !== "web";
      ringScale.stopAnimation();
      ringScale.setValue(1);
      Animated.sequence([
        Animated.timing(ringScale, { toValue: 1.12, duration: 110, useNativeDriver: native }),
        Animated.spring(ringScale, { toValue: 1, ...MOTION_SPRING.snappy, useNativeDriver: native }),
      ]).start();
    }
    prevActive.current = active;
  }, [active, reducedMotion, ringScale]);

  return (
    <PressableScale
      haptic="selection"
      accessibilityRole="radio"
      accessibilityLabel={preset.name}
      aria-checked={active}
      onPress={onSelect}
      style={styles.orbItem}
      contentStyle={styles.orbItemInner}
    >
      <Animated.View
        style={[
          styles.orbCircleWrap,
          {
            borderWidth: active ? 1.5 : 0.5,
            borderColor: active
              ? (isDark ? "rgba(226,236,250,0.88)" : accent)
              : (isDark ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.84)"),
            transform: [{ scale: ringScale }],
          },
        ]}
      >
        <LiquidGlassSurface glass tint="light" variant="capsule" borderRadius={21} style={StyleSheet.absoluteFill} />
        <LinearGradient
          colors={[preset.background[0], preset.background[2]]}
          start={{ x: 0.2, y: 0.1 }}
          end={{ x: 0.85, y: 0.95 }}
          style={[styles.orbCore, { borderColor: isDark ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.84)" }]}
        />
      </Animated.View>
      <Text style={[styles.orbLabel, { color: active ? ink : muted, fontWeight: active ? "700" : "500" }]} numberOfLines={1}>
        {preset.name}
      </Text>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  container: { gap: 12 },
  presetHeaderRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  subLabel: { fontSize: 12, fontWeight: "600" },
  systemPillWrap: { borderRadius: RADIUS.pill, backgroundColor: "transparent", overflow: "hidden" },
  systemPill: {
    borderRadius: RADIUS.pill,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  systemPillText: { fontSize: 11.5, fontWeight: "600" },
  orbRow: { alignSelf: "center", width: "100%", maxWidth: 288, flexDirection: "row", justifyContent: "center", gap: 8 },
  orbItem: { flex: 1, backgroundColor: "transparent" },
  orbItemInner: { alignItems: "center", gap: 5 },
  orbCircleWrap: {
    width: 42,
    height: 42,
    borderRadius: 21,
    padding: 2,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "transparent",
    overflow: "hidden",
  },
  orbCore: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 0.5,
  },
  orbLabel: { fontSize: 11.5 },
  sliderSection: { gap: 8, paddingTop: 2 },
  sliderLabelRow: { flexDirection: "row", alignItems: "center", gap: 5 },
  trackWrap: {
    height: THUMB_SIZE + 4,
    justifyContent: "center",
    position: "relative",
  },
  trackWell: {
    height: TRACK_HEIGHT,
    borderRadius: RADIUS.pill,
    overflow: "hidden",
    justifyContent: "center",
  },
  midpointTick: {
    position: "absolute",
    left: "50%",
    marginLeft: -1,
    width: 2,
    height: TRACK_HEIGHT - 6,
    borderRadius: 1,
  },
  thumbWrap: {
    position: "absolute",
    left: 0,
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: THUMB_SIZE / 2,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "transparent",
  },
  thumbRefractDot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
