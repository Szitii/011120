import { useMemo } from "react";
import { Animated, Platform } from "react-native";

/** iOS slides one page over the other; elsewhere the page curls. */
export const USE_IOS_PAGE_SLIDE = Platform.OS === "ios";

export function createPageMotion() {
  return { angle: new Animated.Value(0), fold: new Animated.Value(200) };
}

export function usePageClip({ angle, fold }: ReturnType<typeof createPageMotion>, halfClip: number) {
  return useMemo(() => {
    const rotation = angle.interpolate({ inputRange: [-45, 45], outputRange: ["-45deg", "45deg"] });
    const inverseRotation = angle.interpolate({ inputRange: [-45, 45], outputRange: ["45deg", "-45deg"] });
    const shift = Animated.subtract(fold, halfClip);
    return {
      outer: { transform: [{ rotate: rotation }, { translateX: shift }] },
      inner: { transform: [{ translateX: Animated.multiply(shift, -1) }, { rotate: inverseRotation }] },
      inverseRotation,
    };
  }, [angle, fold, halfClip]);
}
