import { SPLASH_CONFIG } from "./splashConfig";

export function createJellies() {
  return SPLASH_CONFIG.jellyfish.lanes.slice(0, SPLASH_CONFIG.jellyfish.count).map(lane => ({
    ...lane, x: lane.laneX, angle: 0, contraction: 0, delayedContraction: 0,
  }));
}

const JELLY_FADE_MS = 500;
const HERO_ENTRY_MS = 1350;
const hero = SPLASH_CONFIG.jellyfish.lanes[0]!;
const HERO_ENTRY_OFFSET = hero.y + hero.scale * 1.18 / 2 + 0.04;

export function jellyfishEntry(ageMs: number, reduced: boolean) {
  "worklet";
  const fade = Math.max(0, Math.min(ageMs / JELLY_FADE_MS, 1));
  const rise = Math.max(0, Math.min(ageMs / HERO_ENTRY_MS, 1));
  return {
    opacity: 1 - (1 - fade) ** 3,
    heroOffset: reduced ? 0 : -HERO_ENTRY_OFFSET * (1 - rise * rise * (3 - 2 * rise)),
  };
}

export function fingertipRadius(width: number, height: number) {
  return Math.min(30, Math.min(width, height) * SPLASH_CONFIG.heartfelt.wipeRadius) / height;
}

export type Jelly = ReturnType<typeof createJellies>[number];

export type WipePoint = { x: number; y: number; active: boolean; stroke: number };
export const NO_WIPE: WipePoint = { x: 0, y: 0, active: false, stroke: 0 };

export function readWipe(current: WipePoint, previous: WipePoint) {
  "worklet";
  const continuing = current.stroke === previous.stroke;
  return {
    previousX: continuing ? previous.x : current.x,
    previousY: continuing ? previous.y : current.y,
    draw: current.stroke > 0 && (
      current.active || !continuing || current.x !== previous.x || current.y !== previous.y
    ),
  };
}

function pulse(phase: number) {
  "worklet";
  const p = ((phase % 1) + 1) % 1;
  if (p < 0.28) {
    const u = p / 0.28;
    return { contraction: Math.sin(u * Math.PI * 0.5), thrust: Math.sin(u * Math.PI) };
  }
  const u = (p - 0.28) / 0.72;
  return { contraction: Math.cos(u * Math.PI * 0.5) ** 2, thrust: 0.16 * Math.exp(-u * 3.2) };
}

export function advanceJellies(jellies: Jelly[], dt: number, elapsed: number, amplitude: number) {
  "worklet";
  for (const jelly of jellies) {
    jelly.phase = (jelly.phase + dt * jelly.freq * (0.78 + 0.22 * amplitude)) % 1;
    const { contraction, thrust } = pulse(jelly.phase);
    jelly.contraction = contraction;
    jelly.delayedContraction = pulse(jelly.phase - 0.14).contraction;

    const speed = (0.36 + thrust * 1.65) * amplitude;
    const dy = jelly.vy * speed;
    const previousX = jelly.x;
    jelly.x = jelly.laneX + Math.sin(elapsed * 0.42 + jelly.seed) * jelly.laneSway;
    jelly.y += dy * dt;

    const dx = (jelly.x - previousX) / Math.max(dt, 0.001);
    jelly.angle = Math.max(-0.28, Math.min(0.28, -Math.atan2(dx, dy + 0.05) * 0.55));

    const margin = 0.30 + jelly.scale * 0.45;
    if (jelly.y > 1 + margin) jelly.y = -margin;
  }
}
