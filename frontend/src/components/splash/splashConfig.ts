export const SPLASH_ASSETS = {
  pearlJellyfish: require("../../../assets/splash/pearl-jellyfish.jpg") as number,
};

export const SPLASH_CONFIG = {
  palette: "sage",
  paletteColors: {
    name: "月影鼠尾草",
    top: [0.495, 0.562, 0.534],
    mid: [0.578, 0.64, 0.614],
    bot: [0.352, 0.424, 0.398],
    frost: [0.815, 0.848, 0.834],
    pearl: [0.95, 1, 0.98],
  },
  performance: { maxDpr: 1.25, sharpScale: 1, blurScale: 0.25 },
  heartfelt: {
    mistOpacity: 0.08,
    blurSpread: 3.3,
    wipeRadius: 0.105,
    reFogSpeed: 0.1,
    rainAmount: 0.76,
    dropSpeed: 0.85,
    refraction: 1.15,
  },
  jellyfish: { count: 5, swimAmplitude: 1.25, tentacleSway: 1.15 },
  atmosphere: { caustics: 0.17, bloom: 0.03, showWatermark: true },
  timing: { autoDismissMs: 3600, idleAfterWipeMs: 2200, fadeOutMs: 420, reducedFadeOutMs: 220 },
};

export const MASK_SIZE = { width: 256, height: 512 };

export const WATERMARK = [
  "drifting through translucent tides,",
  "a quiet breath before waking.",
  "STILLNESS  ·  01",
];

export const WATERMARK_SIZE = { width: 512, height: 1024 };
