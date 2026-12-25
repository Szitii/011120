import "../errors/global-handlers";
import "../state/web-back";
import { useEffect, useRef } from "react";
import { Animated, StyleSheet, View } from "react-native";
import { useSkin } from "../theme/SkinProvider";
import { AmbientBackdrop } from "../components/AmbientBackdrop";
import { useReducedMotion } from "../theme/motionTokens";

export function RoomBackdrop({ night }: { night: boolean }) {
  const { ui, skin } = useSkin();
  const reduced = useReducedMotion();
  const opacity = useRef(new Animated.Value(night ? 1 : 0)).current;
  useEffect(() => {
    const toValue = night ? 1 : 0;
    if (reduced) return opacity.setValue(toValue);
    const fade = Animated.timing(opacity, { toValue, duration: 200, useNativeDriver: true });
    fade.start();
    return () => fade.stop();
  }, [night, reduced, opacity]);
  const [start, middle, end] = ui.background;
  return <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, {
    opacity: Animated.multiply(opacity, 0.24),
  }]}>
    <AmbientBackdrop colors={skin.isDark ? [start, start, middle] : [middle, end, end]} />
  </Animated.View>;
}
