import React from "react";
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { BlurView } from "expo-blur";
import { LinearGradient } from "expo-linear-gradient";
import { BUILTIN_SKINS, GLASS_MATERIAL, type GlassVariant } from "../theme/skinTokens";
import { useSkin } from "../theme/SkinProvider";
import { RADIUS } from "../theme/layoutTokens";

const RIM_WIDTH = 1;

const VARIANT_SHADOW: Record<GlassVariant, { height: number; opacity: number; radius: number; elevation: number }> = {
  chrome: { height: 6, opacity: 0.11, radius: 18, elevation: 3 },
  capsule: { height: 4, opacity: 0.12, radius: 13, elevation: 2 },
  sheet: { height: -4, opacity: 0.15, radius: 22, elevation: 6 },
  popover: { height: 10, opacity: 0.18, radius: 24, elevation: 6 },
};

export function LiquidGlassSurface({
  glass = false,
  variant = "capsule",
  blur = true,
  tint,
  borderRadius = RADIUS.chip,
  style,
  children,
}: {
  glass?: boolean;
  variant?: GlassVariant;
  blur?: boolean;
  tint?: "light" | "dark";
  borderRadius?: number;
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
}) {
  const { skin, ui } = useSkin();
  const isDark = tint ? tint === "dark" : skin.isDark;
  const material = isDark === skin.isDark ? skin.glass : BUILTIN_SKINS[isDark ? "titanium" : "default"].glass;
  const intensity = isDark
    ? GLASS_MATERIAL.variants[variant].darkIntensity
    : GLASS_MATERIAL.variants[variant].lightIntensity;
  const shadow = VARIANT_SHADOW[variant];
  const innerRadius = Math.max(0, borderRadius - RIM_WIDTH);

  return (
    /* Layer 1: Background / Outer Soft Shadow or Solid Card Surface */
    <View
      pointerEvents={children ? "auto" : "none"}
      style={[
        { borderRadius },
        glass
          ? [
              styles.shadowBase,
              {
                shadowColor: ui.shadow,
                shadowOffset: { width: 0, height: shadow.height },
                shadowOpacity: isDark ? shadow.opacity * 1.4 : shadow.opacity,
                shadowRadius: shadow.radius,
                elevation: shadow.elevation,
              },
            ]
          : [
              styles.solidCard,
              { backgroundColor: ui.white, borderColor: ui.line },
            ],
        style,
      ]}
    >
      {/* Layer 2: Continuous 1px LinearGradient Rim -> Concentric Glass Core (360° seamless, zero miter seams) */}
      {glass && (
        <LinearGradient
          pointerEvents="none"
          colors={material.rimColors}
          locations={material.rimLocations}
          start={{ x: 0.1, y: 0 }}
          end={{ x: 0.9, y: 1 }}
          style={[StyleSheet.absoluteFill, styles.rimShell, { borderRadius }]}
        >
          <View style={[styles.glassCore, { borderRadius: innerRadius }]}>
            {blur && (
              <BlurView
                intensity={intensity}
                tint={isDark ? "dark" : "light"}
                experimentalBlurMethod={Platform.OS === "android" ? "dimezisBlurView" : undefined}
                style={StyleSheet.absoluteFill}
              />
            )}
            <View
              pointerEvents="none"
              style={[StyleSheet.absoluteFill, { backgroundColor: material.tintColor }]}
            />
          </View>
        </LinearGradient>
      )}

      {/* Layer 3: Interactive Content (always crisp on top) */}
      {children ? <View style={styles.contentLayer}>{children}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  shadowBase: {
    backgroundColor: "transparent",
  },
  solidCard: {
    borderWidth: StyleSheet.hairlineWidth,
  },
  rimShell: {
    padding: RIM_WIDTH,
    overflow: "hidden",
  },
  glassCore: {
    flex: 1,
    overflow: "hidden",
  },
  contentLayer: {
    zIndex: 2,
  },
});
