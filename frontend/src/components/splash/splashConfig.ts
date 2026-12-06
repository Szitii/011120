import type { SkinPresetId, SkinTheme } from "../../theme/skinTokens";

export const SPLASH_ASSETS = {
  pearlJellyfish: require("../../../assets/splash/pearl-jellyfish.jpg") as number,
  watermark: require("../../../assets/splash/lucid-tide-watermark.png") as number,
};

// The visual defaults follow webgl2.html, with the smaller fingertip wipe radius.
export const DEFAULT_CONFIG = {
  palette: 'mistBlue' as const,
  maxDpr: 1.25,
  heartfelt: {
    mistOpacity: 0.24,     // 未擦区域绵密冷调晨雾厚度（擦开后 100% 清除）
    blurSpread: 4.20,      // 未擦区域重霜柔焦强度（0.25x 双通道高斯模糊）
    wipeRadius: 0.08,      // 指腹半径以短边为基准，双端限制为 30 个逻辑像素
    reFogSpeed: 0.10,      // 缓慢柔和回雾（保留约 3.2s 清晰窗口）
    rainAmount: 0.76,      // Heartfelt 水珠密度
    dropSpeed: 0.85,       // 水珠滑落速度
    refraction: 1.15       // Heartfelt 折射强度
  },
  jellyfish: {
    count: 4,              // 固定最多 4 只：1 主角 + 1 中景 + 2 远景虚化
    swimAmplitude: 1.18,   // 收缩推进与滑行幅度
    tentacleSway: 1.15,    // 腕口与触须滞后摆动幅度
    // 4 条完全错开的水平泳道、景深缩放与初始相位（杜绝扎堆，自然游出边界）
    lanes: [
      // [0] 主角水母（前景锐利，偏右泳道，t=0 位于黄金视觉核心）
      { laneX: 0.62, laneSway: 0.048, y: 0.42, vy: 0.046, scale: 0.41, alpha: 0.98, depthSoft: 0.0000, phase: 0.06, freq: 0.31, seed: 1.1 },
      // [1] 中景水母（略小，偏左泳道，错开高度与相位）
      { laneX: 0.29, laneSway: 0.042, y: 0.70, vy: 0.040, scale: 0.29, alpha: 0.86, depthSoft: 0.0018, phase: 0.48, freq: 0.35, seed: 2.7 },
      // [2] 远景虚化水母 A（较小，右侧远景泳道）
      { laneX: 0.84, laneSway: 0.032, y: 0.16, vy: 0.033, scale: 0.20, alpha: 0.60, depthSoft: 0.0075, phase: 0.28, freq: 0.40, seed: 4.9 },
      // [3] 远景虚化水母 B（最小，左侧远景泳道）
      { laneX: 0.14, laneSway: 0.030, y: 0.92, vy: 0.030, scale: 0.18, alpha: 0.54, depthSoft: 0.0092, phase: 0.74, freq: 0.43, seed: 7.3 }
    ]
  },
  atmosphere: {
    caustics: 0.16,        // 清透水下焦散光斑
    bloom: 0.03,           // 极克制柔光，不糊平水母纹理
    showWatermark: false   // 关闭水底诗行水印
  },
  palettes: {
    // 默认：清透深浅冰雾蓝（压深半个度、零褐灰脏感，白色珍珠水母一擦即亮）
    mistBlue: {
      name: '雾蓝',
      top:   [0.372, 0.486, 0.596],   // 清澈冷调上层冰蓝
      mid:   [0.448, 0.562, 0.668],   // 干净通透中层雾蓝
      bot:   [0.212, 0.326, 0.438],   // 深邃澄澈水下冰蓝
      frost: [0.835, 0.888, 0.935],   // 绵密清冷的晨雾薄纱
      pearl: [0.96,  0.99,  1.00]
    },
    dustyRose: {
      name: '雾灰粉',
      top:   [0.553, 0.417, 0.501],
      mid:   [0.659, 0.496, 0.581],
      bot:   [0.378, 0.268, 0.348],
      frost: [0.931, 0.856, 0.902],
      pearl: [1.00, 0.97, 0.99]
    },
    moonGray: {
      name: '月影雾灰',
      top:   [0.462, 0.476, 0.508],
      mid:   [0.558, 0.568, 0.596],
      bot:   [0.306, 0.320, 0.350],
      frost: [0.866, 0.883, 0.912],
      pearl: [0.98, 0.99, 1.00]
    },
    midnightTitanium: {
      name: '午夜钛黑',
      top:   [0.055, 0.072, 0.112],
      mid:   [0.095, 0.125, 0.185],
      bot:   [0.145, 0.195, 0.240],
      frost: [0.680, 0.745, 0.835],
      pearl: [0.93, 0.96, 1.00]
    }
  }
};

export const SPLASH_CONFIG = {
  ...DEFAULT_CONFIG,
  paletteColors: DEFAULT_CONFIG.palettes[DEFAULT_CONFIG.palette],
  performance: { maxDpr: DEFAULT_CONFIG.maxDpr, sharpScale: 1, blurScale: 0.25 },
  timing: { autoDismissMs: 3600, idleAfterWipeMs: 2200, fadeOutMs: 500 },
};

const SPLASH_PALETTE_BY_PRESET = {
  default: "moonGray",
  pearl: "dustyRose",
  glacier: "mistBlue",
} as const satisfies Record<SkinPresetId, keyof typeof DEFAULT_CONFIG.palettes>;

export type SplashPalette = typeof SPLASH_CONFIG.paletteColors;

export function splashPaletteForPreset(preset: SkinPresetId | undefined): SplashPalette {
  return preset ? DEFAULT_CONFIG.palettes[SPLASH_PALETTE_BY_PRESET[preset]] : SPLASH_CONFIG.paletteColors;
}

function parseHexRgb(hex: string): [number, number, number] | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return null;
  const n = parseInt(match[1]!, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function splashPaletteForSkin(skin: SkinTheme, selectedPreset?: SkinPresetId): SplashPalette {
  if (skin.name === "自定义流光") {
    const c0 = parseHexRgb(skin.background[0]);
    const c1 = parseHexRgb(skin.background[1]);
    const c2 = parseHexRgb(skin.background[2]);
    if (c0 && c1 && c2) {
      if (skin.isDark) {
        const clampDark = (v: number) => Math.max(0.04, Math.min(0.34, v));
        return {
          name: skin.name,
          top: [clampDark(c0[0]), clampDark(c0[1]), clampDark(c0[2])],
          mid: [clampDark(c1[0]), clampDark(c1[1]), clampDark(c1[2])],
          bot: [clampDark(c2[0]), clampDark(c2[1]), clampDark(c2[2])],
          frost: [Math.min(0.84, c1[0] + 0.45), Math.min(0.86, c1[1] + 0.45), Math.min(0.90, c1[2] + 0.45)],
          pearl: [0.94, 0.97, 1.00],
        };
      }
      return {
        name: skin.name,
        top: [c0[0] * 0.56, c0[1] * 0.56, c0[2] * 0.56],
        mid: [c1[0] * 0.64, c1[1] * 0.64, c1[2] * 0.64],
        bot: [c2[0] * 0.36, c2[1] * 0.36, c2[2] * 0.36],
        frost: [c0[0] * 0.94, c0[1] * 0.94, c0[2] * 0.94],
        pearl: [0.98, 0.99, 1.00],
      };
    }
  }
  if (skin.isDark || skin.id === "titanium") {
    return DEFAULT_CONFIG.palettes.midnightTitanium;
  }
  const key = selectedPreset ?? (skin.id in SPLASH_PALETTE_BY_PRESET ? (skin.id as SkinPresetId) : undefined);
  return splashPaletteForPreset(key);
}

export function splashFirstFrame(palette: SplashPalette) {
  return `rgb(${palette.mid.map(channel => Math.round(channel * 255)).join(",")})`;
}

export const SPLASH_FIRST_FRAME = splashFirstFrame(SPLASH_CONFIG.paletteColors);
export const MASK_SIZE = { width: 256, height: 512 };
