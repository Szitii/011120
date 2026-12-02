import React from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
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
 * 顶部/底部纯背景色平滑羽化渐变遮罩：
 * 采用 6 段非均匀透明度曲线从 0% 透明自然过渡至当前皮肤页面底色，
 * 避免矩形 BlurView 叠加产生的台阶感，把玻璃模糊保留给悬浮胶囊本身。
 */
export function ProgressiveBlurEdge({
  edge,
  height = 68,
  style,
}: {
  edge: "top" | "bottom";
  height?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const { ui } = useSkin();
  const baseHex = edge === "top" ? ui.background[0] : ui.background[2];

  const colors = edge === "top"
    ? ([
        toAlpha(baseHex, 0.96),
        toAlpha(baseHex, 0.82),
        toAlpha(baseHex, 0.56),
        toAlpha(baseHex, 0.28),
        toAlpha(baseHex, 0.08),
        toAlpha(baseHex, 0),
      ] as const)
    : ([
        toAlpha(baseHex, 0),
        toAlpha(baseHex, 0.08),
        toAlpha(baseHex, 0.28),
        toAlpha(baseHex, 0.56),
        toAlpha(baseHex, 0.84),
        toAlpha(baseHex, 0.96),
      ] as const);

  return (
    <View
      pointerEvents="none"
      style={[
        styles.base,
        edge === "top" ? styles.top : styles.bottom,
        { height },
        style,
      ]}
    >
      <LinearGradient
        colors={colors}
        locations={[0, 0.2, 0.42, 0.68, 0.88, 1]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
    </View>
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
