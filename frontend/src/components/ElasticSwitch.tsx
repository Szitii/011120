import { Animated, StyleSheet, View } from "react-native";
import { Pressable } from "./TouchTarget";
import { LinearGradient } from "expo-linear-gradient";
import { GlassRim } from "./LiquidGlassSurface";
import { NeumorphicWell } from "./NeumorphicWell";
import { GLASS_MATERIAL } from "../theme/skinTokens";
import { RADIUS } from "../theme/layoutTokens";
import { useElasticMotion } from "../theme/motionTokens";
import { useSkin } from "../theme/SkinProvider";
import { hapticImpactLight } from "../utils/haptics";

const TRACK_WIDTH = 44;
const TRACK_HEIGHT = 26;
const EDGE_INSET = 3;
const THUMB_SIZE = TRACK_HEIGHT - EDGE_INSET * 2;

export function ElasticSwitch({ value, onValueChange, disabled = false, accessibilityLabel }: {
  value: boolean;
  onValueChange: (value: boolean) => void;
  disabled?: boolean;
  accessibilityLabel: string;
}) {
  const { skin } = useSkin();
  const { position, scaleX, scaleY } = useElasticMotion(value ? 1 : 0);
  const glowOpacity = position.interpolate({ inputRange: [0, 1], outputRange: [0, 1], extrapolate: "clamp" });
  const trailOpacity = position.interpolate({ inputRange: [0, 1], outputRange: [0, 0.4], extrapolate: "clamp" });
  const translateX = position.interpolate({
    inputRange: [0, 1],
    outputRange: [0, TRACK_WIDTH - THUMB_SIZE - EDGE_INSET * 2],
    extrapolate: "clamp",
  });
  const shadow = GLASS_MATERIAL.floatingShadow[skin.isDark ? "dark" : "light"];

  return (
    <Pressable accessibilityRole="switch" accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked: value, disabled }} disabled={disabled}
      onPress={() => {
        hapticImpactLight();
        onValueChange(!value);
      }}
      style={[styles.hitArea, disabled && styles.disabled]}>
      <View pointerEvents="none" style={styles.track}>
        <NeumorphicWell borderRadius={RADIUS.chip} style={StyleSheet.absoluteFill} />
        <Animated.View style={[StyleSheet.absoluteFill, { opacity: trailOpacity }]}>
          <LinearGradient colors={skin.glass.controlGlow} style={styles.trackGlow} />
        </Animated.View>
        <Animated.View style={[styles.thumb, {
          backgroundColor: skin.glass.dropletFill,
          boxShadow: `0px 1px 4px -1px ${shadow}`,
          transform: [{ translateX }, { scaleX }, { scaleY }],
        }]}>
          <Animated.View style={[StyleSheet.absoluteFill, { opacity: glowOpacity }]}>
            <LinearGradient colors={skin.glass.controlGlow} style={styles.innerGlow} />
          </Animated.View>
          <GlassRim stops={skin.glass.rimStops} />
        </Animated.View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  hitArea: { minWidth: 44, minHeight: 44, justifyContent: "center", alignItems: "center", flexShrink: 0 },
  disabled: { opacity: 0.5 },
  track: { width: TRACK_WIDTH, height: TRACK_HEIGHT, borderRadius: RADIUS.chip, overflow: "hidden" },
  trackGlow: { ...StyleSheet.absoluteFill, borderRadius: RADIUS.chip },
  innerGlow: { position: "absolute", top: 2, bottom: 2, left: 2, right: 2, borderRadius: RADIUS.chip },
  thumb: {
    position: "absolute", top: EDGE_INSET, left: EDGE_INSET, width: THUMB_SIZE, height: THUMB_SIZE,
    borderRadius: RADIUS.chip,
  },
});
