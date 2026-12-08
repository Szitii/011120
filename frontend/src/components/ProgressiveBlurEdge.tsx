import React, { useEffect, useRef } from "react";
import { Animated, Platform, StyleSheet, type StyleProp, type ViewStyle } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { useSkin } from "../theme/SkinProvider";

function toAlpha(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return `rgba(246,245,240,${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

/**
 * 极轻贴边羽化遮罩：
 * 严格收窄羽化高度并去除实心白条，避免大面积发雾与状态栏下方色块断层。
 */
export function ProgressiveBlurEdge({
  edge,
  height = 28,
  opaqueTop = 0,
  opaqueBottom = 0,
  topOpacity = 0.72,
  baseColor,
  visible = true,
  style,
}: {
  edge: "top" | "bottom";
  height?: number;
  opaqueTop?: number;
  opaqueBottom?: number;
  topOpacity?: number;
  baseColor?: string;
  visible?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { ui } = useSkin();
  const opacity = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const previousVisible = useRef(visible);
  useEffect(() => {
    if (previousVisible.current === visible) return;
    previousVisible.current = visible;
    const fade = Animated.timing(opacity, {
      toValue: visible ? 1 : 0, duration: 160, useNativeDriver: Platform.OS !== "web", isInteraction: false,
    });
    fade.start();
    return () => fade.stop();
  }, [opacity, visible]);
  const baseHex = baseColor ?? (edge === "top" ? ui.background[0] : ui.background[2]);

  // 压紧有效高度，防止调用方传入过大高度导致半屏发雾
  const effectiveHeight = edge === "top"
    ? Math.min(height, Math.max(24, opaqueTop + 18))
    : Math.min(height, Math.max(26, opaqueBottom + 20));

  const colors = edge === "top"
    ? ([
        toAlpha(baseHex, topOpacity),
        toAlpha(baseHex, 0.34),
        toAlpha(baseHex, 0.08),
        toAlpha(baseHex, 0),
      ] as const)
    : ([
        toAlpha(baseHex, 0),
        toAlpha(baseHex, 0.12),
        toAlpha(baseHex, 0.45),
        toAlpha(baseHex, 0.78),
      ] as const);

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.base,
        edge === "top" ? styles.top : styles.bottom,
        { height: effectiveHeight, opacity },
        style,
      ]}
    >
      <LinearGradient
        colors={colors}
        locations={[0, 0.38, 0.72, 1]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  base: {
    position: "absolute",
    left: 0,
    right: 0,
    zIndex: 10,
    overflow: "hidden",
  },
  top: { top: 0 },
  bottom: { bottom: 0 },
});
