import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bubbleColors, bubbleCorners } from "../src/theme/chatBubbles.ts";
import { BUILTIN_SKINS, deriveDynamicSkin, themePalette } from "../src/theme/skinTokens.ts";

function luminance(color: string) {
  assert.match(color, /^#[a-f\d]{6}$/i);
  const [r, g, b] = [1, 3, 5].map(i => {
    const x = parseInt(color.slice(i, i + 2), 16) / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

test("普通气泡不透底，预设和动态昼夜配色的正文对比度至少 4.5", () => {
  const skins = Object.values(BUILTIN_SKINS);
  for (let h = 0; h < 360; h += 10) {
    for (const t of [0, 0.25, 0.49, 0.5, 0.75, 1]) skins.push(deriveDynamicSkin(h, t));
  }
  for (const skin of skins) {
    const ui = themePalette(skin);
    for (const id of ["auto", "ice", "rose", "taupe", "mauve"] as const) {
      const { mineBg, mineText, otherBg } = bubbleColors(id, ui, skin.isDark);
      assert.notEqual(mineBg, otherBg);
      for (const [bg, fg] of [[mineBg, mineText], [otherBg, ui.ink]]) {
        const a = luminance(bg), b = luminance(fg);
        assert.ok((Math.max(a,b) + 0.05) / (Math.min(a,b) + 0.05) >= 4.5, [id, bg, fg].join(" "));
      }
    }
  }
});

test("云雾白自动气泡保持中性，连续气泡只收紧相邻角", () => {
  const ui = themePalette(BUILTIN_SKINS.default);
  const { mineBg } = bubbleColors("auto", ui, false);
  const channels = mineBg.slice(1).match(/../g)!.map(v => parseInt(v, 16));
  assert.ok(Math.max(...channels) - Math.min(...channels) <= 1);
  const first = bubbleCorners(true, false, true);
  const last = bubbleCorners(false, true, false);
  assert.equal(first.borderBottomRightRadius, last.borderTopLeftRadius);
  assert.ok(first.borderTopRightRadius > first.borderBottomRightRadius);
  assert.ok(last.borderBottomLeftRadius > last.borderTopLeftRadius);
});

test("聊天时间线不挂实时模糊，保留波形及大图本地操作", () => {
  const chat = readFileSync(new URL("../src/chat/ChatScreen.tsx", import.meta.url), "utf8");
  const timeline = chat.slice(chat.indexOf("<FlatList\n"), chat.indexOf("<MediaLightbox"));
  assert.ok(timeline.startsWith("<FlatList\n"));
  assert.ok(timeline.includes("<ChatBubbleMotionRow"));
  assert.doesNotMatch(timeline, /<BlurView|bubbleGleam/);
  assert.match(chat, /<ChatPhotoActions/);
  assert.match(timeline, /<VoiceWaveLine/);
});
