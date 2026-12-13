import { RADIUS } from "./layoutTokens.ts";
import type { UiPalette } from "./skinTokens.ts";

export type BubbleSkinId = "auto" | "rose" | "mauve" | "ice" | "taupe";

const tones = {
  rose:  { light: "#EED8DE", dark: "#573E49" },
  mauve: { light: "#E4DEF1", dark: "#494159" },
  ice:   { light: "#D7E7F6", dark: "#334B61" },
  taupe: { light: "#E9E0D3", dark: "#50483E" },
};

// Mix once against a fixed neutral so scrolling over a glow never changes a bubble.
function tint(base: string, accent: string, amount: number) {
  if (!/^#[\da-f]{6}$/i.test(accent)) return base;
  return "#" + [1, 3, 5].map(index => {
    const a = parseInt(base.slice(index, index + 2), 16);
    const b = parseInt(accent.slice(index, index + 2), 16);
    return Math.round(a + (b - a) * amount).toString(16).padStart(2, "0");
  }).join("");
}

export function bubbleColors(id: BubbleSkinId, ui: UiPalette, dark: boolean) {
  const mineBg = id === "auto"
    ? dark ? tint("#25262A", ui.accent, 0.27) : tint("#FFFFFF", ui.accent, 0.17)
    : tones[id][dark ? "dark" : "light"];
  return {
    mineBg,
    mineText: ui.ink,
    otherBg: dark ? "#292A2F" : "#FFFFFF",
  };
}

export function bubbleCorners(mine: boolean, previous: boolean, next: boolean) {
  const outer = RADIUS.bubble;
  const join = RADIUS.micro;
  return {
    borderTopLeftRadius: !mine && previous ? join : outer,
    borderBottomLeftRadius: !mine && next ? join : outer,
    borderTopRightRadius: mine && previous ? join : outer,
    borderBottomRightRadius: mine && next ? join : outer,
  };
}
