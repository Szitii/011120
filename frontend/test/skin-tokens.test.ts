import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BUILTIN_SKINS, themePalette } from "../src/theme/skinTokens.ts";

test("all light built-in skins preserve pure crisp white canvas and dark charcoal ink", () => {
  for (const key of ["default", "glacier", "pearl"] as const) {
    const skin = BUILTIN_SKINS[key];
    assert.equal(skin.isDark, false);
    assert.equal(skin.colors.canvas, "#FFFFFF");
    assert.equal(skin.colors.ink, "#18181B");
    assert.ok(skin.chatBubbles.humanFill.length > 0);
    assert.ok(skin.chatBubbles.aiFill.length > 0);
  }
});

test("the skin picker keeps all four presets selectable by their own IDs", () => {
  assert.deepEqual(
    Object.entries(BUILTIN_SKINS).map(([key, skin]) => [key, skin.id]),
    [["default", "default"], ["glacier", "glacier"], ["pearl", "pearl"], ["titanium", "titanium"]],
  );
  assert.equal(BUILTIN_SKINS.titanium.isDark, true);
  assert.equal(BUILTIN_SKINS.titanium.colors.tabInactive, "#94A3B8");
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

test("layout, glass, and typography tokens maintain concentric geometry and dark luminance hierarchy", async () => {
  const { RADIUS, SPACING } = await import("../src/theme/layoutTokens.ts");
  const { GLASS_MATERIAL } = await import("../src/theme/skinTokens.ts");
  const { TYPOGRAPHY, scaleTextStyle } = await import("../src/theme/typographyTokens.ts");

  assert.equal(RADIUS.cardOuter, RADIUS.cardInner + SPACING.concentricPadding);
  assert.equal(SPACING.screenInset, 16);
  assert.equal(SPACING.gridGap, 12);
  assert.equal(SPACING.sectionGap, 20);
  assert.notEqual(BUILTIN_SKINS.titanium.colors.surface, BUILTIN_SKINS.titanium.colors.canvas);
  assert.notEqual(GLASS_MATERIAL.bevel.light.topLeft, GLASS_MATERIAL.bevel.light.bottomRight);
  assert.notEqual(GLASS_MATERIAL.innerBevel.light.topLeft, GLASS_MATERIAL.innerBevel.light.bottomRight);
  assert.deepEqual(Object.keys(GLASS_MATERIAL.variants), ["chrome", "capsule", "sheet", "popover"]);
  assert.deepEqual(Object.keys(TYPOGRAPHY), ["display", "title", "body", "caption", "micro"]);
  assert.equal(scaleTextStyle(TYPOGRAPHY.body, 1.3).fontSize, TYPOGRAPHY.body.fontSize * 1.3);
});

test("all skins define continuous gradient rim tokens and LiquidGlassSurface avoids 4-side miter borders", () => {
  for (const skin of Object.values(BUILTIN_SKINS)) {
    assert.ok(Array.isArray(skin.glass.rimColors) && skin.glass.rimColors.length >= 3, `${skin.id} rimColors`);
    assert.ok(Array.isArray(skin.glass.rimLocations), `${skin.id} rimLocations`);
    assert.equal(skin.glass.rimColors.length, skin.glass.rimLocations.length, `${skin.id} rim length match`);
    assert.equal(typeof skin.glass.tintColor, "string");
  }

  const glassSource = readFileSync(new URL("../src/components/LiquidGlassSurface.tsx", import.meta.url), "utf8");
  for (const forbidden of ["borderTopColor", "borderRightColor", "borderBottomColor", "borderLeftColor"]) {
    assert.equal(glassSource.includes(forbidden), false, `LiquidGlassSurface must not contain ${forbidden}`);
  }
});
