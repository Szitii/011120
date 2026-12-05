import { useEffect, useMemo, useRef } from "react";
import { Animated, Easing, Platform, StyleSheet, View, type DimensionValue, type StyleProp, type ViewStyle } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { useSkin, useThemedStyles } from "./SkinProvider";
import { CHROME, RADIUS } from "./layoutTokens";
import { useReducedMotion } from "./motionTokens";
import type { UiPalette } from "./skinTokens";

const ROWS = [0, 1, 2] as const;
const CHAT_WIDTHS = ["52%", "66%", "42%", "57%"] as const;
const SHIMMER_CYCLE_MS = 1600;

function ShimmerBlock({
  style,
  baseColor,
  shimmerColors,
  progress,
  reducedMotion,
}: {
  style: StyleProp<ViewStyle>;
  baseColor: string;
  shimmerColors: readonly [string, string, string];
  progress: Animated.Value;
  reducedMotion: boolean;
}) {
  if (reducedMotion) {
    const breathOpacity = progress.interpolate({
      inputRange: [0, 0.5, 1],
      outputRange: [0.55, 0.85, 0.55],
    });
    return <Animated.View style={[style, { backgroundColor: baseColor, opacity: breathOpacity }]} />;
  }

  const translateX = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [-180, 360],
  });

  return (
    <View style={[style, { backgroundColor: baseColor, overflow: "hidden" }]}>
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { width: 160, transform: [{ translateX }] }]}>
        <LinearGradient
          colors={shimmerColors}
          start={{ x: 0, y: 0.25 }}
          end={{ x: 1, y: 0.75 }}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
    </View>
  );
}

export function ScreenSkeleton({ variant, label }: {
  variant: "feed" | "list" | "chat";
  label: string;
}) {
  const { skin } = useSkin();
  const styles = useThemedStyles(createStyles);
  const reducedMotion = useReducedMotion();
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const native = Platform.OS !== "web";
    progress.setValue(0);
    const loop = Animated.loop(
      Animated.timing(progress, {
        toValue: 1,
        duration: reducedMotion ? 1800 : SHIMMER_CYCLE_MS,
        easing: reducedMotion ? Easing.inOut(Easing.sin) : Easing.inOut(Easing.ease),
        useNativeDriver: native,
      }),
    );
    loop.start();
    return () => {
      loop.stop();
      progress.stopAnimation();
    };
  }, [progress, reducedMotion]);

  const baseColor = skin.isDark ? "rgba(218, 228, 244, 0.10)" : "rgba(138, 146, 160, 0.13)";
  const shimmerColors = useMemo(
    () => (skin.isDark
      ? (["transparent", "rgba(232, 240, 255, 0.16)", "transparent"] as const)
      : (["transparent", "rgba(255, 255, 255, 0.62)", "transparent"] as const)),
    [skin.isDark],
  );

  const block = (width: DimensionValue) => (
    <ShimmerBlock
      style={[styles.line, { width }]}
      baseColor={baseColor}
      shimmerColors={shimmerColors}
      progress={progress}
      reducedMotion={reducedMotion}
    />
  );

  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label}
      aria-busy style={variant === "chat" ? styles.chat : styles.stack}>
      {variant === "chat" ? CHAT_WIDTHS.map((width, index) => (
        <ShimmerBlock
          key={width}
          style={[styles.bubble, { width }, index % 2 === 1 && styles.bubbleRight]}
          baseColor={baseColor}
          shimmerColors={shimmerColors}
          progress={progress}
          reducedMotion={reducedMotion}
        />
      )) : ROWS.map(row => (
        <View key={row} style={variant === "feed" ? styles.card : styles.listItem}>
          <View style={styles.row}>
            <ShimmerBlock
              style={styles.avatar}
              baseColor={baseColor}
              shimmerColors={shimmerColors}
              progress={progress}
              reducedMotion={reducedMotion}
            />
            <View style={styles.copy}>{block("36%")}{block(variant === "feed" ? "23%" : "64%")}</View>
          </View>
          {variant === "feed" && <View style={styles.stack}>{block("92%")}{block("63%")}</View>}
        </View>
      ))}
    </View>
  );
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  stack: { gap: 12 },
  chat: { flex: 1, justifyContent: "flex-end", padding: CHROME.screenInset, gap: 12 },
  card: { gap: 12, padding: CHROME.screenInset, borderRadius: RADIUS.bubble, backgroundColor: ui.white },
  listItem: { paddingVertical: 6 },
  row: { flexDirection: "row", alignItems: "center", gap: 12 },
  copy: { flex: 1, gap: 8 },
  line: { height: 10, borderRadius: RADIUS.pill },
  avatar: { width: 40, height: 40, borderRadius: RADIUS.pill },
  bubble: { height: 40, borderRadius: RADIUS.bubble },
  bubbleRight: { alignSelf: "flex-end" },
});
