import { useLayoutEffect, useRef, useState } from "react";
import { Animated, StyleSheet, Text } from "react-native";
import { Pressable } from "../components/TouchTarget";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { useSkin } from "../theme/SkinProvider";
import { RADIUS, SPACING } from "../theme/layoutTokens";
import { MOTION_SPRING, REDUCED_MOTION_FADE_MS, useReducedMotion } from "../theme/motionTokens";
import { hapticImpactLight } from "../utils/haptics";
import { followLabel } from "./social-display";

export type CapsuleAction = {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  selected?: boolean;
};

export function FollowCapsule({ following, mutual, ...props }: Omit<CapsuleAction, "label" | "selected"> & {
  following: boolean; mutual: boolean;
}) {
  return <ActionCapsule {...props} selected={following} label={followLabel(following, mutual)} />;
}

const PRESS = 0.94;
const REBOUND = 1.04;
const FADE_MS = 200;

export function ActionCapsule({ label, selected = false, disabled, onPress, large }: CapsuleAction & { large?: boolean }) {
  const { ui, skin } = useSkin();
  const reduced = useReducedMotion();
  const released = useRef(false);
  const scale = useRef(new Animated.Value(1)).current;
  const fade = useRef(new Animated.Value(1)).current;
  const [current, setCurrent] = useState({ label, selected });
  const [previous, setPrevious] = useState<typeof current>();

  useLayoutEffect(() => {
    if (current.label === label && current.selected === selected) return;
    fade.setValue(0);
    setPrevious(current);
    setCurrent({ label, selected });
    Animated.timing(fade, {
      toValue: 1, duration: reduced ? REDUCED_MOTION_FADE_MS : FADE_MS, useNativeDriver: true,
    }).start(({ finished }) => { if (finished) setPrevious(undefined); });
  }, [current, label, selected, reduced, fade]);

  function press() {
    released.current = true;
    hapticImpactLight();
    if (!reduced) {
      scale.setValue(PRESS);
      Animated.sequence([REBOUND, 1].map(toValue =>
        Animated.spring(scale, { ...MOTION_SPRING.snappy, toValue, overshootClamping: true }))).start();
    }
    onPress();
  }

  function face(value: typeof current, opacity: Animated.AnimatedInterpolation<number> | Animated.Value) {
    return <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.face,
      !value.selected && { backgroundColor: skin.isDark ? skin.colors.surface : ui.primaryFill }, { opacity }]}>
      {value.selected && <LiquidGlassSurface glass variant="capsule" silverRim borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />}
      <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.text, { color: value.selected ? ui.ink : ui.primaryInk }]}>{value.label}</Text>
    </Animated.View>;
  }

  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }}
    disabled={disabled} hitSlop={SPACING.concentricPadding}
    onPressIn={() => { released.current = false; if (!reduced) scale.setValue(PRESS); }}
    onPressOut={() => { if (!released.current && !reduced) Animated.spring(scale, { ...MOTION_SPRING.snappy, toValue: 1 }).start(); }}
    onPress={press}>
    <Animated.View style={[large ? styles.profile : styles.inline, !reduced && { transform: [{ scale }] }]}>
      {previous && face(previous, fade.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }))}
      {face(current, fade)}
    </Animated.View>
  </Pressable>;
}

const styles = StyleSheet.create({
  profile: { height: 40 },
  inline: { width: 84, height: 32 },
  face: { borderRadius: RADIUS.pill, alignItems: "center", justifyContent: "center", paddingHorizontal: SPACING.concentricPadding },
  text: { fontSize: 13, fontWeight: "600" },
});
