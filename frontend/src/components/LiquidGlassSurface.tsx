import { useMemo, type ReactNode } from "react";
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { BlurView } from "expo-blur";
import { GlassTopLeftSheen } from "./GlassSheen";
import { BUILTIN_SKINS, GLASS_MATERIAL, type GlassRimStop, type GlassVariant } from "../theme/skinTokens";
import { useSkin } from "../theme/SkinProvider";
import { RADIUS, SOFT_SURFACE_SHADOW } from "../theme/layoutTokens";

/**
 * 原生 Retina 级四向高光玻璃边：
 * 替代 1x 栅格化 SVG 描边，消除 iOS 高清屏放大发虚与双影问题。
 */
export function GlassRim({ stops, borderRadius = RADIUS.chip }: {
  stops: readonly GlassRimStop[];
  borderRadius?: number;
}) {
  const { skin } = useSkin();
  const isDark = skin.isDark;
  const topLeftColor = stops[0]?.[1]
    ? (isDark ? "rgba(255,255,255,0.28)" : "rgba(255,255,255,0.92)")
    : (isDark ? "rgba(255,255,255,0.26)" : "rgba(255,255,255,0.88)");
  const bottomRightColor = isDark
    ? "rgba(210,224,244,0.16)"
    : "rgba(96,110,130,0.18)";

  return (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        {
          borderRadius,
          borderWidth: Platform.OS === "web" ? 1 : StyleSheet.hairlineWidth * 1.5,
          borderTopColor: topLeftColor,
          borderLeftColor: topLeftColor,
          borderRightColor: bottomRightColor,
          borderBottomColor: bottomRightColor,
          backgroundColor: "transparent",
        },
      ]}
    />
  );
}

const VARIANT_SHADOW: Record<GlassVariant, string> = {
  chrome: "0px 2px 6px -2px",
  capsule: "0px 1px 4px -1px",
  sheet: "0px -2px 10px -3px",
  popover: "0px 4px 10px -3px",
};

const WEB_ISOLATE_STYLE = Platform.OS === "web" ? ({ isolation: "isolate" } as unknown as ViewStyle) : undefined;

export function LiquidGlassSurface({
  glass = false,
  silverRim = false,
  variant = "capsule",
  blur = true,
  tint,
  borderRadius = RADIUS.chip,
  style,
  children,
}: {
  glass?: boolean;
  silverRim?: boolean;
  variant?: GlassVariant;
  blur?: boolean;
  tint?: "light" | "dark";
  borderRadius?: number;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}) {
  const { skin, ui } = useSkin();
  const isDark = tint ? tint === "dark" : skin.isDark;
  const finish = isDark ? "dark" : "light";
  const material = isDark === skin.isDark ? skin.glass : BUILTIN_SKINS[isDark ? "titanium" : "default"].glass;
  const intensity = isDark
    ? GLASS_MATERIAL.variants[variant].darkIntensity
    : GLASS_MATERIAL.variants[variant].lightIntensity;
  const panel = variant === "sheet" || variant === "popover";

  const resolvedRadius = useMemo(() => {
    const flat = StyleSheet.flatten(style);
    return typeof flat?.borderRadius === "number" ? flat.borderRadius : borderRadius;
  }, [borderRadius, style]);

  const borderTopLeft = isDark ? "rgba(255,255,255,0.28)" : "rgba(255,255,255,0.92)";
  const borderBottomRight = isDark ? "rgba(210,224,244,0.16)" : "rgba(96,110,130,0.20)";

  return (
    <View pointerEvents={children ? "auto" : "none"} style={[
      { borderRadius: resolvedRadius },
      glass
        ? { boxShadow: `${VARIANT_SHADOW[variant]} ${GLASS_MATERIAL.floatingShadow[finish]}` }
        : [SOFT_SURFACE_SHADOW, { backgroundColor: ui.white, shadowColor: ui.shadow }],
      style,
      glass ? { backgroundColor: "transparent", borderRadius: resolvedRadius } : undefined,
    ]}>
      {glass && (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.glassCore, WEB_ISOLATE_STYLE, { borderRadius: resolvedRadius }]}>
          {blur && Platform.OS !== "android" && (
            <BlurView
              intensity={intensity}
              tint={isDark ? "systemUltraThinMaterialDark" : "systemUltraThinMaterialLight"}
              style={[StyleSheet.absoluteFill, { borderRadius: resolvedRadius, overflow: "hidden" }]}
            />
          )}
          <View style={[StyleSheet.absoluteFill, {
            borderRadius: resolvedRadius,
            backgroundColor: panel ? GLASS_MATERIAL.floatingPanelTint[finish] : material.tintColor,
          }]} />
          <GlassTopLeftSheen isDark={isDark} borderRadius={resolvedRadius} />
          <View style={[StyleSheet.absoluteFill, {
            borderRadius: resolvedRadius,
            borderWidth: Platform.OS === "web" ? 1 : StyleSheet.hairlineWidth * 1.5,
            borderTopColor: borderTopLeft,
            borderLeftColor: borderTopLeft,
            borderRightColor: borderBottomRight,
            borderBottomColor: borderBottomRight,
            ...(silverRim && { borderWidth: 0.5, borderTopColor: ui.highlight, borderLeftColor: ui.highlight,
              borderRightColor: ui.highlight, borderBottomColor: ui.highlight }),
          }]} />
        </View>
      )}
      {children ? <View style={styles.contentLayer}>{children}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  glassCore: { overflow: "hidden", backgroundColor: "transparent" },
  contentLayer: { zIndex: 2, backgroundColor: "transparent" },
});
