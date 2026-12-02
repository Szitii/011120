import { useMemo, useState, type ReactNode } from "react";
import { PixelRatio, Platform, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { BlurView } from "expo-blur";
import { Image } from "expo-image";
import { GlassTopLeftSheen } from "./GlassSheen";
import { BUILTIN_SKINS, GLASS_MATERIAL, type GlassRimStop, type GlassVariant } from "../theme/skinTokens";
import { useSkin } from "../theme/SkinProvider";
import { glassRimSource } from "../theme/glassRim";
import { RADIUS, SOFT_SURFACE_SHADOW } from "../theme/layoutTokens";

export function GlassRim({ stops, borderRadius = RADIUS.chip }: {
  stops: readonly GlassRimStop[];
  borderRadius?: number;
}) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const source = useMemo(() => size.width > 1 && size.height > 1
    ? { uri: glassRimSource(size.width, size.height, borderRadius, stops) }
    : undefined, [size, borderRadius, stops]);

  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius, overflow: "hidden", backgroundColor: "transparent" }]} onLayout={({ nativeEvent: { layout } }) => {
      const width = PixelRatio.roundToNearestPixel(layout.width);
      const height = PixelRatio.roundToNearestPixel(layout.height);
      setSize(current => current.width === width && current.height === height ? current : { width, height });
    }}>
      {source && <Image source={source} cachePolicy="memory" contentFit="fill" style={[StyleSheet.absoluteFill, { borderRadius }]} />}
    </View>
  );
}

const VARIANT_SHADOW: Record<GlassVariant, string> = {
  chrome: "0px 4px 15px -4px",
  capsule: "0px 3px 10px -2px",
  sheet: "0px -4px 20px -5px",
  popover: "0px 8px 20px -4px",
};

const WEB_ISOLATE_STYLE = Platform.OS === "web" ? ({ isolation: "isolate" } as unknown as ViewStyle) : undefined;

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

  return (
    <View pointerEvents={children ? "auto" : "none"} style={[
      { borderRadius: resolvedRadius },
      glass
        ? { boxShadow: `${VARIANT_SHADOW[variant]} ${GLASS_MATERIAL.floatingShadow[finish]}` }
        : [SOFT_SURFACE_SHADOW, { backgroundColor: ui.white, shadowColor: ui.shadow }],
      style,
      glass ? { backgroundColor: "transparent", borderRadius: resolvedRadius } : undefined,
    ]}>
      {glass && <>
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
        </View>
        <GlassRim stops={material.rimStops} borderRadius={resolvedRadius} />
      </>}
      {children ? <View style={styles.contentLayer}>{children}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  glassCore: { overflow: "hidden", backgroundColor: "transparent" },
  contentLayer: { zIndex: 2, backgroundColor: "transparent" },
});
