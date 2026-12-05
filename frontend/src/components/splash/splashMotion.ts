import { SPLASH_CONFIG } from "./splashConfig";

const initialJellies = [
  { x: 0.51, y: 0.49, homeX: 0.51, homeY: 0.49, orbitRx: 0.042, orbitRy: 0.052, orbitSpeed: 0.24,
    scale: 0.29, alpha: 0.96, depthSoft: 0, phase: 0.10, freq: 0.33, seed: 1.1, lift: 0.045 },
  { x: 0.18, y: 0.85, homeX: 0.18, homeY: 0.85, orbitRx: 0.044, orbitRy: 0.035, orbitSpeed: 0.18,
    scale: 0.145, alpha: 0.58, depthSoft: 0.007, phase: 0.47, freq: 0.39, seed: 4.3, lift: 0.029 },
  { x: 0.82, y: 0.141, homeX: 0.82, homeY: 0.141, orbitRx: 0.040, orbitRy: 0.035, orbitSpeed: 0.20,
    scale: 0.115, alpha: 0.48, depthSoft: 0.009, phase: 0.83, freq: 0.46, seed: 7.5, lift: 0.022 },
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

    const orbit = elapsed * jelly.orbitSpeed + jelly.seed;
    const curve = Math.sin(elapsed * 0.55 + jelly.seed) * 0.009 * amplitude;
    const targetX = jelly.homeX + Math.sin(orbit) * jelly.orbitRx;
    const targetY = jelly.homeY + Math.sin(orbit * 0.72 + 0.8) * jelly.orbitRy;
    const dx = (targetX - jelly.x) * 1.45 + curve * (0.4 + thrust);
    const dy = (targetY - jelly.y) * 1.45 + thrust * jelly.lift * amplitude;
    jelly.x += dx * dt;
    jelly.y += dy * dt;
    jelly.angle = Math.max(-0.28, Math.min(0.28, -dx * 1.8));
  }
}
