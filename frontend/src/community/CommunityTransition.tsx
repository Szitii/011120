import { useLayoutEffect, useRef, type ReactNode } from "react";
import { Animated, Easing } from "react-native";

export function CommunityTransition({ children, visible = true, reducedMotion }: {
  children: ReactNode;
  visible?: boolean;
  reducedMotion: boolean;
}) {
  const opacity = useRef(new Animated.Value(reducedMotion ? 1 : 0)).current;
  useLayoutEffect(() => {
    if (!visible || reducedMotion) {
      opacity.setValue(1);
      return;
    }
    opacity.setValue(0);
    const animation = Animated.timing(opacity, {
      toValue: 1, duration: 240, easing: Easing.out(Easing.cubic), useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [opacity, reducedMotion, visible]);

  return <Animated.View style={{ flex: 1, opacity }}>{children}</Animated.View>;
}
