import React, { useEffect, useRef } from "react";
import { Animated, Easing, Platform, StyleSheet, type StyleProp, type ViewStyle } from "react-native";
import { REDUCED_MOTION_FADE_MS, useReducedMotion } from "../theme/motionTokens";

const TAB_SWITCH_DURATION_MS = 180;
const TAB_SWITCH_OFFSET_Y = 6;

/**
 * 底栏 Tab 切换对称轻浮容器：
 * - visible 由 false → true 时执行对称轻浮入场
 *   （translateY: 6 → 0, opacity: 0 → 1，180ms Easing.out(Easing.cubic)，无整页缩放）
 * - Reduce Motion 下退化为柔和淡入。
 */
export function TabDepthTransition({
  visible,
  style,
  children,
}: {
  visible: boolean;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}) {
  const reducedMotion = useReducedMotion();
  const translateY = useRef(new Animated.Value(visible && !reducedMotion ? 0 : TAB_SWITCH_OFFSET_Y)).current;
  const opacity = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const wasVisible = useRef(visible);

  useEffect(() => {
    if (visible && !wasVisible.current) {
      const native = Platform.OS !== "web";
      translateY.stopAnimation();
      opacity.stopAnimation();

      if (reducedMotion) {
        translateY.setValue(0);
        opacity.setValue(0);
        Animated.timing(opacity, {
          toValue: 1,
          duration: REDUCED_MOTION_FADE_MS,
          useNativeDriver: native,
        }).start();
      } else {
        translateY.setValue(TAB_SWITCH_OFFSET_Y);
        opacity.setValue(0);
        Animated.parallel([
          Animated.timing(translateY, {
            toValue: 0,
            duration: TAB_SWITCH_DURATION_MS,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: native,
          }),
          Animated.timing(opacity, {
            toValue: 1,
            duration: TAB_SWITCH_DURATION_MS,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: native,
          }),
        ]).start();
      }
    }
    wasVisible.current = visible;
  }, [opacity, reducedMotion, translateY, visible]);

  useEffect(() => () => {
    translateY.stopAnimation();
    opacity.stopAnimation();
  }, [opacity, translateY]);

  return (
    <Animated.View
      style={[
        styles.base,
        style,
        visible ? { opacity, transform: [{ translateY }] } : undefined,
      ]}
    >
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  base: { flex: 1 },
});
