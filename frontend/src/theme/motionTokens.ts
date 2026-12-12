import { useEffect, useRef, useSyncExternalStore } from "react";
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
    stiffness: 380, damping: 30, mass: 0.8,
    useNativeDriver: true,
  },
  /** 抽屉、Tab 切换、页面过渡 */
  smooth: {
    stiffness: 280, damping: 28, mass: 0.9,
    useNativeDriver: true,
  },
  /** 玻璃滑块滑动与回弹 */
  liquid: {
    stiffness: 240, damping: 24, mass: 0.9,
    useNativeDriver: Platform.OS !== "web",
    isInteraction: false,
  },
  /** 书本、大图回位 */
  gentle: {
    stiffness: 190, damping: 24, mass: 1,
    useNativeDriver: true,
  },
} as const;

export type MotionPreset = keyof typeof MOTION_SPRING;

let reduced: boolean | undefined;
const listeners = new Set<() => void>();
let subscription: ReturnType<typeof AccessibilityInfo.addEventListener> | undefined;
let version = 0;

function updateMotion(enabled: boolean) {
  version++;
  reduced = enabled;
  listeners.forEach(notify => notify());
}

function subscribeMotion(notify: () => void) {
  listeners.add(notify);
  if (!subscription) {
    subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", updateMotion);
    const request = ++version;
    void AccessibilityInfo.isReduceMotionEnabled().then(value => {
      if (version === request) updateMotion(value);
    }).catch(() => {});
  }
  return () => {
    listeners.delete(notify);
    if (!listeners.size) {
      version++;
      subscription?.remove();
      subscription = undefined;
      reduced = undefined;
    }
  };
}

export function useReducedMotion(initialValue = false): boolean {
  const snapshot = () => reduced ?? initialValue;
  return useSyncExternalStore(subscribeMotion, snapshot, snapshot);
}

export function resistedDrag(distance: number, limit = 96) {
  const extra = Math.max(0, distance - limit);
  return Math.min(limit, Math.max(0, distance)) + extra / (1 + extra / limit);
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
  settledSpring: { stiffness: 320, damping: 36, mass: 1, overshootClamping: true, useNativeDriver: true },
  sheetSpring: { damping: 22, stiffness: 280, mass: 0.9 },
  cardSpring: { damping: 20, stiffness: 300, mass: 0.8 },
  pressScale: 0.97,
  scrimDuration: 180,
} as const;
