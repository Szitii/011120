import React from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { RADIUS } from "../theme/layoutTokens";
import { useSkin } from "../theme/SkinProvider";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import { PressableScale, type PressableHaptic } from "./PressableScale";

export type CapsuleIconPlacement = "leadingIcon" | "trailingChevron" | "balanced";

/**
 * 同心圆角计算：确保内层圆角与外层容器保持一致视觉间距。
 */
export function concentricRadius(outerRadius: number, innerPadding: number): number {
  return Math.max(4, outerRadius - innerPadding);
}

/**
 * 非对称光学内边距补偿：
 * - 左侧图标 + 文字：paddingLeft 收紧 3px，补偿图标留白使视觉重心居中
 * - 文字 + 右侧箭头：paddingRight 收紧 3px
 */
export function opticalCapsulePadding(
  placement: CapsuleIconPlacement = "balanced",
  baseHorizontal = 14,
): { paddingLeft: number; paddingRight: number } {
  if (placement === "leadingIcon") {
    return { paddingLeft: Math.max(4, baseHorizontal - 3), paddingRight: baseHorizontal };
  }
  if (placement === "trailingChevron") {
    return { paddingLeft: baseHorizontal, paddingRight: Math.max(4, baseHorizontal - 3) };
  }
  return { paddingLeft: baseHorizontal, paddingRight: baseHorizontal };
}

export function OpticalCapsule({
  placement = "balanced",
  baseHorizontal = 14,
  borderRadius = RADIUS.pill,
  haptic = "impactLight",
  tint,
  disabled = false,
  onPress,
  style,
  contentStyle,
  accessibilityLabel,
  accessibilityHint,
  children,
}: {
  placement?: CapsuleIconPlacement;
  baseHorizontal?: number;
  borderRadius?: number;
  haptic?: PressableHaptic;
  tint?: "light" | "dark";
  disabled?: boolean;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  children: React.ReactNode;
}) {
  const { skin } = useSkin();
  const isDark = tint ? tint === "dark" : skin.isDark;
  const rimColor = isDark ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.72)";
  const pad = opticalCapsulePadding(placement, baseHorizontal);

  return (
    <PressableScale
      variant="capsule"
      haptic={haptic}
      disabled={disabled}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      style={[
        styles.wrap,
        {
          borderRadius,
          borderWidth: 0.5,
          borderColor: rimColor,
        },
        style,
      ]}
      contentStyle={[styles.inner, pad, { borderRadius }, contentStyle]}
    >
      <LiquidGlassSurface glass tint={tint} variant="capsule" borderRadius={borderRadius} style={StyleSheet.absoluteFill} />
      <View style={styles.content}>{children}</View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  wrap: {
    backgroundColor: "transparent",
    overflow: "hidden",
  },
  inner: {
    minHeight: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  content: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
});
