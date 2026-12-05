import { SPLASH_CONFIG } from "./splashConfig";

const initialJellies = [
  { x: 0.60, y: 0.36, homeX: 0.58, homeY: 0.42, orbitRx: 0.14, orbitRy: 0.16, orbitSpeed: 0.24, vx: -0.015, vy: 0.045, scale: 0.40, alpha: 0.96, depthSoft: 0.0,   phase: 0.10, freq: 0.33, seed: 1.1, isHero: true },
  { x: 0.34, y: 0.62, homeX: 0.36, homeY: 0.60, orbitRx: 0.15, orbitRy: 0.15, orbitSpeed: 0.21, vx:  0.014, vy: 0.042, scale: 0.30, alpha: 0.88, depthSoft: 0.0,   phase: 0.56, freq: 0.37, seed: 2.7, isHero: true },
  { x: 0.24, y: 0.25, homeX: 0.28, homeY: 0.30, orbitRx: 0.12, orbitRy: 0.14, orbitSpeed: 0.19, vx:  0.018, vy: 0.056, scale: 0.26, alpha: 0.76, depthSoft: 0.002, phase: 0.32, freq: 0.40, seed: 4.3, isHero: false },
  { x: 0.76, y: 0.68, homeX: 0.72, homeY: 0.66, orbitRx: 0.12, orbitRy: 0.15, orbitSpeed: 0.22, vx: -0.019, vy: 0.052, scale: 0.24, alpha: 0.70, depthSoft: 0.004, phase: 0.78, freq: 0.42, seed: 5.9, isHero: false },
  { x: 0.50, y: 0.18, homeX: 0.50, homeY: 0.22, orbitRx: 0.16, orbitRy: 0.12, orbitSpeed: 0.17, vx:  0.014, vy: 0.044, scale: 0.21, alpha: 0.58, depthSoft: 0.006, phase: 0.90, freq: 0.46, seed: 7.5, isHero: false },
];

export function createJellies() {
  return initialJellies.slice(0, SPLASH_CONFIG.jellyfish.count).map(jelly => ({
    ...jelly, angle: 0, contraction: 0, delayedContraction: 0,
  }));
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
    jelly.phase = (jelly.phase + dt * jelly.freq * (0.75 + 0.25 * amplitude)) % 1;
    const { contraction, thrust } = pulse(jelly.phase);
    jelly.contraction = contraction;
    jelly.delayedContraction = pulse(jelly.phase - 0.14).contraction;

    const speed = (0.38 + thrust * 1.75) * amplitude;
    const curve = Math.sin(elapsed * 0.55 + jelly.seed) * 0.016 * amplitude;
    if (jelly.isHero) {
      const orbit = elapsed * jelly.orbitSpeed + jelly.seed;
      const targetX = jelly.homeX + Math.sin(orbit) * jelly.orbitRx;
      const targetY = jelly.homeY + Math.sin(orbit * 0.72 + 0.8) * jelly.orbitRy;
      const dx = (targetX - jelly.x) * 1.45 + curve * (0.4 + thrust);
      const dy = (targetY - jelly.y) * 1.45 + thrust * 0.045 * amplitude;
      jelly.x += dx * dt;
      jelly.y += dy * dt;
      jelly.angle = Math.max(-0.42, Math.min(0.42, -dx * 1.8));
    } else {
      const dx = (jelly.vx + curve) * speed;
      const dy = jelly.vy * speed;
      jelly.x += dx * dt;
      jelly.y += dy * dt;
      jelly.angle = -Math.atan2(dx, dy) * 0.85;

      const margin = 0.34;
      if (jelly.y > 1 + margin) {
        jelly.y = -margin;
        jelly.x = 0.14 + ((jelly.x + 0.37) % 0.72);
      }
      if (jelly.x > 1 + margin) jelly.x = -margin;
      if (jelly.x < -margin) jelly.x = 1 + margin;
    }
  }
}
