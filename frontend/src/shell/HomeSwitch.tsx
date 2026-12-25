import { useEffect, useRef, useState } from "react";
import { Animated, StyleSheet } from "react-native";
import { AmbientBackdrop } from "../components/AmbientBackdrop";
import { useReducedMotion } from "../theme/motionTokens";

/** From one companion's home to another's: the room dims, changes and comes back. One at a time. */
export function useHomeSwitch(currentId: string | undefined, select: (companionId: string) => void) {
  const reducedMotion = useReducedMotion();
  const opacity = useRef(new Animated.Value(1)).current;
  const [switching, setSwitching] = useState(false);
  useEffect(() => () => opacity.stopAnimation(), [opacity]);
  function switchTo(companionId: string) {
    if (switching || companionId === currentId) return;
    if (reducedMotion) return select(companionId);
    setSwitching(true);
    Animated.timing(opacity, { toValue: 0.48, duration: 90, useNativeDriver: true }).start(({ finished }) => {
      if (!finished) return;
      select(companionId);
      Animated.timing(opacity, { toValue: 1, duration: 110, useNativeDriver: true }).start(() => setSwitching(false));
    });
  }
  return { opacity, veiled: switching && !reducedMotion, switchTo };
}

export function HomeSwitchVeil({ veiled, opacity }: Pick<ReturnType<typeof useHomeSwitch>, "veiled" | "opacity">) {
  if (!veiled) return null;
  return <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, {
    opacity: opacity.interpolate({ inputRange: [0.48, 1], outputRange: [0.16, 0] }),
  }]}>
    <AmbientBackdrop />
  </Animated.View>;
}
