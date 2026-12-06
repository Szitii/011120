import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AMBIENT_STOPS, BUILTIN_SKINS, SKIN_PRESET_IDS, skinPresetState, themePalette } from "../src/theme/skinTokens.ts";
import { glassRimSource } from "../src/theme/glassRim.ts";

test("all light built-in skins preserve cool mist or crisp white canvas and dark charcoal ink", () => {
  assert.equal(BUILTIN_SKINS.default.isDark, false);
  assert.equal(BUILTIN_SKINS.default.colors.canvas, "#ECEEF0");
  assert.equal(BUILTIN_SKINS.default.colors.surface, "#F9F9FA");
  assert.equal(BUILTIN_SKINS.default.colors.ink, "#18181B");
  assert.ok(BUILTIN_SKINS.default.chatBubbles.humanFill.length > 0);
  assert.ok(BUILTIN_SKINS.default.chatBubbles.aiFill.length > 0);

  for (const key of ["glacier", "pearl"] as const) {
    const skin = BUILTIN_SKINS[key];
    assert.equal(skin.isDark, false);
    assert.equal(skin.colors.canvas, "#FFFFFF");
    assert.equal(skin.colors.ink, "#18181B");
    assert.ok(skin.chatBubbles.humanFill.length > 0);
    assert.ok(skin.chatBubbles.aiFill.length > 0);
  }
});

test("the skin picker offers three light tones and retains the internal dark palette", () => {
  assert.deepEqual(SKIN_PRESET_IDS.map(id => BUILTIN_SKINS[id].name), ["云雾白", "雾灰粉", "雾霾蓝"]);
  assert.deepEqual(
    Object.entries(BUILTIN_SKINS).map(([key, skin]) => [key, skin.id]),
    [["default", "default"], ["glacier", "glacier"], ["pearl", "pearl"], ["titanium", "titanium"]],
  );
  assert.equal(BUILTIN_SKINS.titanium.isDark, true);
  assert.equal(BUILTIN_SKINS.titanium.colors.tabInactive, "#94A3B8");
});

test("picking a tone preserves manual brightness and the current dark setting", () => {
  assert.deepEqual(skinPresetState("pearl", "default", 0.14), { hue: 342, tone: 0.22, enabled: false });
  assert.deepEqual(skinPresetState("glacier", "pearl", 0.36), { hue: 212, tone: 0.36, enabled: true });
  assert.deepEqual(skinPresetState("default", "titanium", 0.92), { hue: 218, tone: 0.92, enabled: true });
});

test("ice and peach palettes use different page, button and selection colors", () => {
  const glacier = themePalette(BUILTIN_SKINS.glacier);
  const peach = themePalette(BUILTIN_SKINS.pearl);
  assert.notDeepEqual(glacier.background, peach.background);
  assert.notEqual(glacier.accent, peach.accent);
  assert.notEqual(glacier.accentWash, peach.accentWash);
  assert.equal(glacier.white, "#FFFFFF");
  assert.equal(peach.white, "#FFFFFF");
});

test("ambient backdrop stops match every skin and dark mode gets brighter across the canvas", () => {
  const skies = Object.values(BUILTIN_SKINS).map(skin => skin.background);
  assert.equal(new Set(skies.map(colors => colors.join(","))).size, skies.length);
  assert.ok(AMBIENT_STOPS[0] < AMBIENT_STOPS[1] && AMBIENT_STOPS[1] < AMBIENT_STOPS[2]);
  for (const colors of skies) {
    assert.equal(colors.length, AMBIENT_STOPS.length);
    assert.equal(new Set(colors).size, colors.length);
  }
  const darkStops = BUILTIN_SKINS.titanium.background.map(color => parseInt(color.slice(1), 16));
  assert.ok(darkStops[0]! < darkStops[1]! && darkStops[1]! < darkStops[2]!);
});

test("layout, glass, and typography tokens maintain concentric geometry and dark luminance hierarchy", async () => {
  const { RADIUS, SPACING } = await import("../src/theme/layoutTokens.ts");
  const { GLASS_MATERIAL } = await import("../src/theme/skinTokens.ts");
  const { TYPOGRAPHY, scaleTextStyle } = await import("../src/theme/typographyTokens.ts");

  assert.equal(RADIUS.cardOuter, RADIUS.cardInner + SPACING.concentricPadding);
  assert.equal(SPACING.screenInset, 16);
  assert.equal(SPACING.gridGap, 12);
  assert.equal(SPACING.sectionGap, 20);
  assert.notEqual(BUILTIN_SKINS.titanium.colors.surface, BUILTIN_SKINS.titanium.colors.canvas);
  assert.notEqual(GLASS_MATERIAL.well.light.shadow[0], GLASS_MATERIAL.well.light.edge[1]);
  assert.deepEqual(Object.keys(GLASS_MATERIAL.variants), ["chrome", "capsule", "sheet", "popover"]);
  assert.deepEqual(Object.keys(TYPOGRAPHY), ["display", "title", "body", "caption", "micro"]);
  assert.equal(scaleTextStyle(TYPOGRAPHY.body, 1.3).fontSize, TYPOGRAPHY.body.fontSize * 1.3);
});

test("every glass skin draws its gradient on a single hollow 1px stroke", () => {
  for (const skin of Object.values(BUILTIN_SKINS)) {
    const stops = skin.glass.rimStops;
    assert.ok(stops.length >= 3, skin.id);
    assert.equal(stops[0]?.[0], 0);
    assert.equal(stops.at(-1)?.[0], 1);
    assert.deepEqual(stops.map(([offset]) => offset), stops.map(([offset]) => offset).toSorted());
    if (!skin.isDark) assert.ok(stops.some(([, color, opacity]) => color === "#141C2D" && opacity === 0.08));

    const uri = glassRimSource(94, 40, 999, stops);
    const svg = Buffer.from(uri.split(",")[1]!, "base64").toString("ascii");
    assert.equal((svg.match(/<linearGradient /g) ?? []).length, 1);
    assert.equal((svg.match(/<rect /g) ?? []).length, 1);
    assert.match(svg, /<rect x="1\.125" y="1\.125" width="279\.75" height="117\.75" rx="58\.875"\s+fill="none" stroke="url\(#rim\)" stroke-width="2\.25"\/>/);
  }
  const glassSource = readFileSync(new URL("../src/components/LiquidGlassSurface.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(glassSource, /<LinearGradient/);
});
