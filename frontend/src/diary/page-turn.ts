export type PageSlot = 0 | 1;
export type TurnDirection = "next" | "prev";
export type Curl = { direction: TurnDirection; targetId?: string };
export type DragAxis = "none" | "horizontal" | "vertical" | "back";

const MAX_CURL_ANGLE_DEG = 28;
const PAGE_TURN_VELOCITY = 0.18;
const PAGE_TURN_MIN_PROGRESS = 0.14;
/** Before a finger has moved this far, it may still be going anywhere. */
export const GRAB_SLOP_PX = 8;
const BACK_GESTURE_EDGE = 112;
export const BACK_GESTURE_DISTANCE = 56;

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

export function otherPageSlot(slot: PageSlot): PageSlot {
  return slot === 0 ? 1 : 0;
}

/** Where a drag that began at `startX` is going. On a phone one that starts near the left edge leaves the book; the web has its own way for that (`webBack`). */
export function dragAxis(dx: number, dy: number, startX: number, web: boolean, webBack: boolean): DragAxis {
  const horizontal = Math.abs(dx);
  const vertical = Math.abs(dy);
  if (vertical >= GRAB_SLOP_PX && vertical > horizontal) return "vertical";
  if (horizontal < GRAB_SLOP_PX || horizontal < vertical * 1.35) return "none";
  if (web && dx > 0 && webBack) return "none";
  return !web && dx > 0 && startX <= BACK_GESTURE_EDGE ? "back" : "horizontal";
}

/** Whether a page let go of turns over, or falls back: `covered` is how much of the way it was, `vx` how fast the finger went. */
export function turnsOver(direction: TurnDirection, covered: number, vx: number): boolean {
  const along = direction === "next" ? -vx : vx;
  return covered >= 0.46 || (covered >= PAGE_TURN_MIN_PROGRESS && along >= -0.28) || along >= PAGE_TURN_VELOCITY;
}

export function isBackSwipe(dx: number, dy: number): boolean {
  return dx >= BACK_GESTURE_DISTANCE && dx >= Math.abs(dy) * 1.5;
}
