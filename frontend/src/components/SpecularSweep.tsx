import { useEffect, useRef } from "react";
import { Animated, Easing, Platform, StyleSheet, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { useReducedMotion } from "../theme/motionTokens";

/**
 * 触发式镜面扫光（Specular Sweep）：
 * 仅在 triggerKey 变化时于 300ms 内沿斜向柔和掠过玻璃表面一次，零常驻空闲动画；
 * Reduce Motion 下自动关闭。
 */
export function SpecularSweep({
  triggerKey,
  borderRadius = 0,
  active = true,
  strength = 0.28,
}: {
  triggerKey: string | number;
  borderRadius?: number;
  active?: boolean;
  strength?: number;
}) {
  const reducedMotion = useReducedMotion();
  const progress = useRef(new Animated.Value(0)).current;
  const lastKey = useRef(triggerKey);

  useEffect(() => {
    if (triggerKey === lastKey.current) return;
    lastKey.current = triggerKey;
    if (reducedMotion || !active) { progress.stopAnimation(); progress.setValue(0); return; }
    progress.stopAnimation();
    progress.setValue(0);
    Animated.timing(progress, {
      toValue: 1,
      duration: 300,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== "web",
    }).start();
  }, [active, progress, reducedMotion, triggerKey]);

  if (reducedMotion || !active) return null;

  const translateX = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [-140, 260],
  });
  const opacity = progress.interpolate({
    inputRange: [0, 0.25, 0.85, 1],
    outputRange: [0, 0.85, 0.45, 0],
  });

  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius, overflow: "hidden" }]}>
      <Animated.View
        style={[
          styles.beam,
          {
            opacity,
            transform: [{ translateX }, { rotate: "-18deg" }],
          },
        ]}
      >
        <LinearGradient
          colors={["rgba(255,255,255,0)", `rgba(255,255,255,${strength})`, "rgba(255,255,255,0)"]}
          start={{ x: 0, y: 0.5 }}
          end={{ x: 1, y: 0.5 }}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  beam: {
    position: "absolute",
    top: -24,
    bottom: -24,
    width: 72,
  },
});
