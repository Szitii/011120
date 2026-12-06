import React, { useEffect, useRef } from "react";
import { Animated, Easing, Platform, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { useSkin } from "../theme/SkinProvider";
import { useReducedMotion } from "../theme/motionTokens";

export type DewdropLoaderSize = "sm" | "md" | "lg";

const SIZE_MAP: Record<DewdropLoaderSize, { box: number; orb: number }> = {
  sm: { box: 20, orb: 10 },
  md: { box: 28, orb: 14 },
  lg: { box: 38, orb: 18 },
};

/**
 * 凝露涟漪加载器（零新增颜色，纯白/冷银透明叠加 + 尊重 Reduce Motion）
 */
export function DewdropLoader({
  size = "md",
  label,
  accessibilityLabel,
  style,
}: {
  size?: DewdropLoaderSize;
  label?: string;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { skin, ui } = useSkin();
  const reducedMotion = useReducedMotion();
  const rippleAnim = useRef(new Animated.Value(0)).current;
  const dims = SIZE_MAP[size];

  useEffect(() => {
    if (reducedMotion) {
      rippleAnim.setValue(0.35);
      return;
    }
    const native = Platform.OS !== "web";
    const loop = Animated.loop(
      Animated.timing(rippleAnim, {
        toValue: 1,
        duration: 1400,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: native,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [reducedMotion, rippleAnim]);

  const rippleScale = reducedMotion
    ? 1.15
    : rippleAnim.interpolate({ inputRange: [0, 1], outputRange: [0.75, 1.65] });
  const rippleOpacity = reducedMotion
    ? 0.4
    : rippleAnim.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0, 0.7, 0] });
  const orbScale = reducedMotion
    ? 1
    : rippleAnim.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0.92, 1.08, 0.92] });

  const rimColor = skin.isDark ? "rgba(255,255,255,0.46)" : "rgba(255,255,255,0.92)";
  const orbFill = skin.isDark ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.62)";
  const coreBorder = skin.isDark ? "rgba(226,236,250,0.48)" : "rgba(148,163,184,0.42)";

  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel ?? label ?? "正在加载"}
      style={[styles.wrap, style]}
    >
      <View style={[styles.stage, { width: dims.box, height: dims.box }]}>
        <Animated.View
          pointerEvents="none"
          style={[
            styles.ripple,
            {
              width: dims.orb,
              height: dims.orb,
              borderRadius: dims.orb / 2,
              borderColor: rimColor,
              opacity: rippleOpacity,
              transform: [{ scale: rippleScale }],
            },
          ]}
        />
        <Animated.View
          pointerEvents="none"
          style={[
            styles.orb,
            {
              width: dims.orb,
              height: dims.orb,
              borderRadius: dims.orb / 2,
              backgroundColor: orbFill,
              borderColor: coreBorder,
              transform: [{ scale: orbScale }],
            },
          ]}
        />
      </View>
      {label ? <Text style={[styles.label, { color: ui.muted }]}>{label}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  stage: {
    alignItems: "center",
    justifyContent: "center",
  },
  ripple: {
    position: "absolute",
    borderWidth: 1,
  },
  orb: {
    borderWidth: 1,
  },
  label: {
    fontSize: 13,
    fontWeight: "500",
    letterSpacing: 0.2,
  },
});
