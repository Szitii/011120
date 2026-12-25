import { useMemo } from "react";
import { Animated } from "react-native";

const MAX_CURL_ANGLE_DEG = 28;

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function uMaxForAngle(width: number, height: number, angleDeg: number): number {
  const rad = (angleDeg * Math.PI) / 180;
  return (width / 2) * Math.abs(Math.cos(rad)) + (height / 2) * Math.abs(Math.sin(rad));
}

export function computeCurlAngleDeg(
  mode: "next" | "prev",
  relY: number,
  height: number,
  dy: number,
): number {
  const halfH = Math.max(1, height / 2);
  const yNorm = clamp((relY - halfH) / halfH, -1, 1);
  // Small center deadzone so horizontal mid-page swipes stay crisply upright
  let shapedY = 0;
  if (Math.abs(yNorm) >= 0.14) {
    const sign = yNorm > 0 ? 1 : -1;
    shapedY = sign * ((Math.abs(yNorm) - 0.14) / 0.86);
  }
  const baseDeg = shapedY * 21;
  const dyDeg = clamp((-dy / Math.max(110, height * 0.36)) * 18, -18, 18);
  if (mode === "next") {
    return clamp(baseDeg + dyDeg, -MAX_CURL_ANGLE_DEG, MAX_CURL_ANGLE_DEG);
  }
  return clamp(-baseDeg - dyDeg, -MAX_CURL_ANGLE_DEG, MAX_CURL_ANGLE_DEG);
}

export type PageSlot = 0 | 1;
export type TurnDirection = "next" | "prev";
export type Curl = { direction: TurnDirection; targetId?: string };

export function otherPageSlot(slot: PageSlot): PageSlot {
  return slot === 0 ? 1 : 0;
}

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
