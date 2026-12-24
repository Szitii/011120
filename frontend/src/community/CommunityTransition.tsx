import { useLayoutEffect, useRef, type ReactNode } from "react";
import { Animated, Easing, Platform } from "react-native";
import { PageBoundary } from "../errors/ErrorBoundary";
import { MOTION_SPRING, REDUCED_MOTION_FADE_MS } from "../theme/motionTokens";

export function CommunityTransition({
  children,
  visible = true,
  reducedMotion,
  variant = "tab",
  screen,
}: {
  children: ReactNode;
  /** The page's name for an error report, when it is drawn before it is opened. */
  screen?: string;
  visible?: boolean;
  reducedMotion: boolean;
  variant?: "tab" | "detail";
}) {
  const isDetail = variant === "detail";
  const opacity = useRef(new Animated.Value(reducedMotion ? 1 : 0)).current;
  const translateY = useRef(new Animated.Value(reducedMotion ? 0 : isDetail ? 16 : 6)).current;
  const scale = useRef(new Animated.Value(reducedMotion ? 1 : isDetail ? 0.94 : 1)).current;

  useLayoutEffect(() => {
    if (!visible) return;
    const native = Platform.OS !== "web";
    opacity.stopAnimation();
    translateY.stopAnimation();
    scale.stopAnimation();
    if (reducedMotion) {
      translateY.setValue(0);
      scale.setValue(1);
      opacity.setValue(0);
      const animation = Animated.timing(opacity, {
        toValue: 1, duration: REDUCED_MOTION_FADE_MS, easing: Easing.out(Easing.cubic), useNativeDriver: native,
      });
      animation.start();
      return () => animation.stop();
    }
    if (isDetail) {
      opacity.setValue(0);
      translateY.setValue(16);
      scale.setValue(0.94);
      const animation = Animated.parallel([
        Animated.timing(opacity, {
          toValue: 1, duration: 200, easing: Easing.out(Easing.cubic), useNativeDriver: native,
        }),
        Animated.spring(translateY, {
          toValue: 0, ...MOTION_SPRING.smooth, useNativeDriver: native,
        }),
        Animated.spring(scale, {
          toValue: 1, ...MOTION_SPRING.smooth, useNativeDriver: native,
        }),
      ]);
      animation.start();
      return () => animation.stop();
    }
    opacity.setValue(0);
    translateY.setValue(6);
    scale.setValue(1);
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
  }, [isDetail, opacity, reducedMotion, scale, translateY, visible]);

  return (
    <Animated.View style={{ flex: 1, opacity, transform: [{ translateY }, { scale }] }}>
      <PageBoundary resetKey={visible} screen={screen}>{children}</PageBoundary>
    </Animated.View>
  );
}
