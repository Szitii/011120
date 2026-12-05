export const SPLASH_ASSETS = {
  pearlJellyfish: require("../../../assets/splash/pearl-jellyfish.jpg") as number,
};

function rgb(hex: string): [number, number, number] {
  return [1, 3, 5].map(start => Number.parseInt(hex.slice(start, start + 2), 16) / 255) as [number, number, number];
}

export const SPLASH_FIRST_FRAME = "#BDD9EC";

export const SPLASH_CONFIG = {
  palette: "mistBlue",
  paletteColors: {
    name: "雾蓝",
    top: rgb("#D9EFF9"),
    mid: rgb(SPLASH_FIRST_FRAME),
    bot: rgb("#A2C0D7"),
    frost: rgb("#DEEAF4"),
    pearl: rgb("#F1FAFF"),
  },
  performance: { maxDpr: 1.25, sharpScale: 1, blurScale: 0.25 },
  heartfelt: {
    mistOpacity: 0.24,
    blurSpread: 3.3,
    wipeRadius: 0.115,
    reFogSpeed: 0.32,
    rainAmount: 0.76,
    dropSpeed: 0.85,
    refraction: 1.15,
  },
  jellyfish: { count: 3, swimAmplitude: 1.25, tentacleSway: 1.15 },
  atmosphere: { caustics: 0.17, bloom: 0.03 },
  timing: { autoDismissMs: 3600, idleAfterWipeMs: 2200, fadeOutMs: 420, reducedFadeOutMs: 220 },
};

export const NATIVE_MASK_SCALE = 0.25;
export const WEB_MASK_SIZE = { width: 256, height: 512 };

export function splashColors(skinBackground?: readonly [string, string, string]) {
  const { top, mid, bot, frost, pearl } = SPLASH_CONFIG.paletteColors;
  if (!skinBackground) return { top, mid, bot, frost, pearl };

  const tint = (base: number[], hex: string) => {
    const color = rgb(hex);
    return base.map((channel, i) => channel * 0.88 + color[i]! * 0.12);
  };
  return {
    top: tint(top, skinBackground[0]), mid: tint(mid, skinBackground[1]),
    bot: tint(bot, skinBackground[2]), frost: tint(frost, skinBackground[0]),
    pearl: tint(pearl, skinBackground[0]),
  };
}

export type SplashColors = ReturnType<typeof splashColors>;
