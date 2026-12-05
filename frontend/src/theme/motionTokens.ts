import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Platform } from "react-native";

/**
 * Companion World — Motion & Spring Physics Tokens
 * 原生 Animated 弹簧三档参数 + 系统减少动态效果 150ms 淡入淡出降级。
 */

export const REDUCED_MOTION_FADE_MS = 150;
const ELASTIC_SHAPES = { control: [1.18, 0.91], segmented: [1.24, 0.86] } as const;
const ELASTIC_STRETCH_MS = 110;

export const MOTION_SPRING = {
  /** 按钮、开关、弹出菜单 */
  snappy: {
    tension: 320,
    friction: 26,
    useNativeDriver: true,
  },
  /** 抽屉、Tab 切换、页面过渡 */
  smooth: {
    tension: 180,
    friction: 24,
    useNativeDriver: true,
  },
  /** 玻璃滑块滑动与回弹 */
  liquid: {
    tension: 150,
    friction: 22,
    useNativeDriver: Platform.OS !== "web",
    isInteraction: false,
  },
  /** 书本、大图回位 */
  gentle: {
    tension: 110,
    friction: 18,
    useNativeDriver: true,
  },
} as const;

export type MotionPreset = keyof typeof MOTION_SPRING;

export function useReducedMotion(initialValue = false): boolean {
  const [reduced, setReduced] = useState(initialValue);

  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (active) setReduced(Boolean(enabled));
      })
      .catch(() => undefined);

    const subscription = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      (enabled) => {
        if (active) setReduced(Boolean(enabled));
      },
    );

    return () => {
      active = false;
      subscription?.remove?.();
    };
  }, []);

  return reduced;
}

export function animateWithMotion(
  value: Animated.Value,
  toValue: number,
  preset: MotionPreset,
  reducedMotion: boolean,
): Animated.CompositeAnimation {
  if (reducedMotion) {
    return Animated.timing(value, {
      toValue,
      duration: REDUCED_MOTION_FADE_MS,
      useNativeDriver: true,
    });
  }
  return Animated.spring(value, {
    toValue,
    ...MOTION_SPRING[preset],
  });
}


export function useElasticMotion(target: number, shape: keyof typeof ELASTIC_SHAPES = "control") {
  const [maxStretch, minScaleY] = ELASTIC_SHAPES[shape];
  const reducedMotion = useReducedMotion();
  const position = useRef(new Animated.Value(target)).current;
  const stretch = useRef(new Animated.Value(1)).current;
  const previousTarget = useRef(target);
  const scaleY = stretch.interpolate({
    inputRange: [1, maxStretch], outputRange: [1, minScaleY], extrapolate: "clamp",
  });

  useEffect(() => {
    if (reducedMotion) {
      position.setValue(target);
      stretch.setValue(1);
      previousTarget.current = target;
      return;
    }
    if (previousTarget.current === target) return;
    previousTarget.current = target;
    const animation = Animated.parallel([
      animateWithMotion(position, target, "liquid", false),
      Animated.sequence([
        Animated.timing(stretch, {
          toValue: maxStretch,
          duration: ELASTIC_STRETCH_MS,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: Platform.OS !== "web",
          isInteraction: false,
        }),
        animateWithMotion(stretch, 1, "liquid", false),
      ]),
    ]);
    animation.start();
    return () => animation.stop();
  }, [target, reducedMotion, position, stretch, maxStretch]);

  return { position, scaleX: stretch, scaleY };
}

export const motionTokens = {
  sheetSpring: { damping: 22, stiffness: 280, mass: 0.9 },
  cardSpring: { damping: 20, stiffness: 300, mass: 0.8 },
  pressScale: 0.97,
  scrimDuration: 180,
} as const;
