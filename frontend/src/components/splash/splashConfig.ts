export interface FarJellyInstance {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  readonly opacity: number;
  readonly flipX: boolean;
  readonly driftPhase: number;
}

export const SPLASH_CONFIG = {
  layer1_background: {
    brightness: 0.9,
    contrast: 1.06,
    vignette: 0.18,
  },
  layer2_jellyfish: {
    globalSpeed: 0.6,
    blackFloor: 0.18,
    crossfadeSeconds: 1.2,
    heroTrimSeconds: 4.5,
    interactionMode: "pureApproach" as const,
    approachScale: 1.18,
    approachDelayMs: 220,
    holdNearMs: 2000,
    farInstances: [
      { x: 0.15, y: 0.11, scale: 0.22, opacity: 0.48, flipX: false, driftPhase: 0.0 },
      { x: 0.26, y: 0.29, scale: 0.26, opacity: 0.56, flipX: true, driftPhase: 2.1 },
      { x: 0.82, y: 0.13, scale: 0.21, opacity: 0.45, flipX: false, driftPhase: 4.3 },
    ] as readonly FarJellyInstance[],
    mid: {
      x: 0.74,
      y: 0.27,
      scale: 0.45,
    },
    hero: {
      x: 0.48,
      y: 0.56,
      scale: 0.76,
    },
  },
  layer3_constellationTracking: {
    enabled: true,
    breathMode: "pulse" as const,
    breathPeriodSec: 4.8,
    nodeDensity: 15,
    webOpacity: 0.74,
    boxOpacity: 0.86,
  },
  layer4_heartfeltGlass: {
    enabled: true,
    fogBlur: 1.42,
    frostVeil: 0.48,
    rainAmount: 0.53,
    staticDrops: 1.0,
    refraction: 1.87,
    brushSize: 27,
    refogSpeed: 0.49,
  },
  timing: {
    autoDismissMs: 3600,
    idleAfterWipeMs: 2200,
    openingDropDelayMs: 650,
    fadeOutMs: 420,
    reducedFadeOutMs: 220,
  },
} as const;

export const SPLASH_ASSETS = {
  background: require("../../../assets/splash/bg-alien-meadow.jpg"),
  jellyFar: require("../../../assets/splash/jelly-far.mp4"),
  jellyMid: require("../../../assets/splash/jelly-mid.mp4"),
  jellyHero: require("../../../assets/splash/jelly-hero.mp4"),
} as const;
