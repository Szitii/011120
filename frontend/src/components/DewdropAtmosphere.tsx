import React, { useEffect, useRef } from "react";
import { Animated, Easing, Platform, StyleSheet, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { useReducedMotion } from "../theme/motionTokens";
import { useSkin } from "../theme/SkinProvider";

/**
 * 纯视觉呼吸光场氛围层（零新增颜色，仅使用纯白/冷银透明度叠加）：
 * - 柔和径向明暗层次
 * - 2 团大半径缓慢流动的漫反射光斑
 * - 复用于登录页底景与登录后加载过渡，消除空白硬切感。
 */
export function DewdropAtmosphere() {
  const { skin } = useSkin();
  const reducedMotion = useReducedMotion();
  const driftA = useRef(new Animated.Value(0)).current;
  const driftB = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reducedMotion) return;
    const native = Platform.OS !== "web";
    const loopA = Animated.loop(
      Animated.sequence([
        Animated.timing(driftA, {
          toValue: 1,
          duration: 7600,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: native,
        }),
        Animated.timing(driftA, {
          toValue: 0,
          duration: 7600,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: native,
        }),
      ]),
    );
    const loopB = Animated.loop(
      Animated.sequence([
        Animated.timing(driftB, {
          toValue: 1,
          duration: 9400,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: native,
        }),
        Animated.timing(driftB, {
          toValue: 0,
          duration: 9400,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: native,
        }),
      ]),
    );
    loopA.start();
    loopB.start();
    return () => {
      loopA.stop();
      loopB.stop();
    };
  }, [driftA, driftB, reducedMotion]);

  const orbPrimary = skin.isDark ? "rgba(255,255,255,0.09)" : "rgba(255,255,255,0.46)";
  const orbSecondary = skin.isDark ? "rgba(255,255,255,0.06)" : "rgba(255,255,255,0.34)";
  const radialDepth = skin.isDark
    ? (["rgba(255,255,255,0.04)", "rgba(0,0,0,0.0)", "rgba(0,0,0,0.18)"] as const)
    : (["rgba(255,255,255,0.32)", "rgba(255,255,255,0.0)", "rgba(110,118,130,0.10)"] as const);

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <LinearGradient
        colors={radialDepth}
        locations={[0, 0.45, 1]}
        start={{ x: 0.2, y: 0.1 }}
        end={{ x: 0.85, y: 0.95 }}
        style={StyleSheet.absoluteFill}
      />
      <Animated.View
        style={[
          styles.orbA,
          { backgroundColor: orbPrimary },
          !reducedMotion && {
            transform: [
              { translateX: driftA.interpolate({ inputRange: [0, 1], outputRange: [0, 34] }) },
              { translateY: driftA.interpolate({ inputRange: [0, 1], outputRange: [0, 24] }) },
              { scale: driftA.interpolate({ inputRange: [0, 1], outputRange: [1, 1.1] }) },
            ],
          },
        ]}
      />
      <Animated.View
        style={[
          styles.orbB,
          { backgroundColor: orbSecondary },
          !reducedMotion && {
            transform: [
              { translateX: driftB.interpolate({ inputRange: [0, 1], outputRange: [0, -28] }) },
              { translateY: driftB.interpolate({ inputRange: [0, 1], outputRange: [0, -22] }) },
              { scale: driftB.interpolate({ inputRange: [0, 1], outputRange: [1.08, 0.95] }) },
            ],
          },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  orbA: {
    position: "absolute",
    top: "6%",
    left: "-18%",
    width: 360,
    height: 360,
    borderRadius: 180,
  },
  orbB: {
    position: "absolute",
    bottom: "8%",
    right: "-18%",
    width: 340,
    height: 340,
    borderRadius: 170,
  },
});
