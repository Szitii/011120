import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated } from "react-native";

/**
 * Companion World — Motion & Spring Physics Tokens
 * 原生 Animated 弹簧三档参数 + 系统减少动态效果 150ms 淡入淡出降级。
 */

export const REDUCED_MOTION_FADE_MS = 150;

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
  /** 书本、大图回位 */
  gentle: {
    tension: 110,
    friction: 18,
    useNativeDriver: true,
  },
} as const;

export type MotionPreset = keyof typeof MOTION_SPRING;

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);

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


export function useElasticMotion(target: number, preset: MotionPreset) {
  const reducedMotion = useReducedMotion();
  const position = useRef(new Animated.Value(target)).current;
  const stretch = useRef(new Animated.Value(1)).current;
  const previousTarget = useRef(target);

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
      animateWithMotion(position, target, preset, false),
      Animated.sequence([
        Animated.timing(stretch, { toValue: 1.1, duration: 90, useNativeDriver: true }),
        animateWithMotion(stretch, 1, "snappy", false),
      ]),
    ]);
    animation.start();
    return () => animation.stop();
  }, [target, preset, reducedMotion, position, stretch]);

  return { position, stretch };
}
