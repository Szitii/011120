import { useLayoutEffect, useRef, type ReactNode } from "react";
import { Animated, Easing, Platform } from "react-native";
import { REDUCED_MOTION_FADE_MS } from "../theme/motionTokens";

export function CommunityTransition({ children, visible = true, reducedMotion }: {
  children: ReactNode;
  visible?: boolean;
  reducedMotion: boolean;
}) {
  const opacity = useRef(new Animated.Value(reducedMotion ? 1 : 0)).current;
  const translateY = useRef(new Animated.Value(reducedMotion ? 0 : 6)).current;
  useLayoutEffect(() => {
    if (!visible) return;
    const native = Platform.OS !== "web";
    opacity.stopAnimation();
    translateY.stopAnimation();
    if (reducedMotion) {
      translateY.setValue(0);
      opacity.setValue(0);
      const animation = Animated.timing(opacity, {
        toValue: 1, duration: REDUCED_MOTION_FADE_MS, easing: Easing.out(Easing.cubic), useNativeDriver: native,
      });
      animation.start();
      return () => animation.stop();
    }
    opacity.setValue(0);
    translateY.setValue(6);
    const animation = Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1, duration: 180, easing: Easing.out(Easing.cubic), useNativeDriver: native,
      }),
      Animated.timing(translateY, {
        toValue: 0, duration: 180, easing: Easing.out(Easing.cubic), useNativeDriver: native,
      }),
    ]);
    animation.start();
    return () => animation.stop();
  }, [opacity, reducedMotion, translateY, visible]);

  return <Animated.View style={{ flex: 1, opacity, transform: [{ translateY }] }}>{children}</Animated.View>;
}
