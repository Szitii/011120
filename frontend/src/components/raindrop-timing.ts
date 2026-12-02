export const RAINDROP_TIMING = {
  minimum: 1100,
  interactionHold: 650,
  offerEntryAfter: 3000,
  ripple: 620,
  reveal: 360,
  reducedReveal: 220,
  poolSize: 7,
} as const;

export function raindropRevealDelay(now: number, openedAt: number, lastTap?: number): number {
  const minimum = openedAt + RAINDROP_TIMING.minimum;
  const afterInteraction = lastTap === undefined ? minimum : lastTap + RAINDROP_TIMING.interactionHold;
  return Math.max(0, Math.max(minimum, afterInteraction) - now);
}

export function raindropGreeting(hour: number): string {
  if (hour >= 5 && hour < 11) return "早安";
  if (hour >= 11 && hour < 17) return "午后好";
  if (hour >= 17 && hour < 22) return "晚上好";
  return "夜深了";
}
