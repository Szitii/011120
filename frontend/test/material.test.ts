import { test } from "node:test";
import assert from "node:assert/strict";
import { BUILTIN_SKINS, deriveDynamicSkin, themePalette } from "../src/theme/skinTokens.ts";

function luminance(hex: string) {
  const [r, g, b] = hex.slice(1).match(/../g)!.map(pair => {
    const x = parseInt(pair, 16) / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return r * 0.2126 + g * 0.7152 + b * 0.0722;
}

test("动态皮肤三个背景端点和强调色文字达到 AA", () => {
  for (let h = 0; h < 360; h += 3) for (let t = 0; t <= 100; t++) {
    const skin = deriveDynamicSkin(h, t / 100);
    const ui = themePalette(skin);
    const check = (a: string, b: string) => {
      const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
      assert.ok((high + 0.05) / (low + 0.05) >= 4.5, [h, t, a, b].join(" "));
    };
    for (const bg of skin.background) {
      for (const fg of [ui.ink, ui.muted, ui.placeholder, ui.accentInk, skin.colors.inkMute]) check(fg, bg);
    }
    check(ui.onAccent, ui.accent);
  }
});

test("内置皮肤正文、次要文字、占位文字和标签在各背景端点达到 AA", () => {
  for (const skin of Object.values(BUILTIN_SKINS)) {
    const ui = themePalette(skin);
    for (const bg of skin.background) {
      for (const fg of [ui.ink, ui.muted, ui.placeholder, ui.accentInk, skin.colors.inkMute, skin.colors.tabActive]) {
        const [low, high] = [luminance(bg), luminance(fg)].sort((a, b) => a - b);
        assert.ok((high + 0.05) / (low + 0.05) >= 4.5, [skin.id, fg, bg].join(" "));
      }
    }
  }
});
