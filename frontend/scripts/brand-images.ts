/**
 * Draws the provisional app icon, splash and web icons (npm run brand:images; needs Google Chrome).
 * The mark is the round light of the sign-in page (BrandLogoSlot) in the theme's own colours. When the
 * real brand is decided, replace the PNG files under the same names and delete this script.
 */
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const out = (file: string) => fileURLToPath(new URL(`../${file}`, import.meta.url));
// skinTokens: accent and accentInk of 云雾白, and the light text colour of dark surfaces.
const DEEP = "#24334C", BLUE = "#3B5177", LIGHT = "#F8FAFC";

/** The mark in a 100×100 box, `size` of it across. */
const mark = (colour: string, size: number, solid = false) => `<g transform="translate(50 50) scale(${size / 78})" fill="none" stroke="${colour}">
  <circle r="38" stroke-width="1.4" stroke-opacity="${solid ? 1 : 0.42}" fill="${colour}" fill-opacity="${solid ? 0 : 0.08}"/>
  <circle r="28" stroke-width="2" stroke-opacity="${solid ? 1 : 0.9}" fill="${colour}" fill-opacity="${solid ? 0 : 0.16}"/>
  <circle r="14" stroke-width="1.6" stroke-opacity="${solid ? 1 : 0.8}" fill="${colour}" fill-opacity="${solid ? 0 : 0.22}"/>
  <circle r="5" stroke="none" fill="${colour}"/></g>`;
const ground = `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${BLUE}"/><stop offset="1" stop-color="${DEEP}"/></linearGradient></defs><rect width="100" height="100" fill="url(#g)"/>`;

const images: readonly (readonly [file: string, pixels: number, drawing: string])[] = [
  ["assets/brand/icon.png", 1024, ground + mark(LIGHT, 62)],
  // Android cuts the outer third away in whatever shape the phone uses.
  ["assets/brand/adaptive-foreground.png", 1024, mark(LIGHT, 46)],
  ["assets/brand/adaptive-monochrome.png", 1024, mark("#FFFFFF", 46, true)],
  ["assets/brand/notification.png", 96, mark("#FFFFFF", 92, true)],
  ["assets/brand/splash.png", 512, mark(BLUE, 90)],
  ["assets/brand/splash-dark.png", 512, mark(LIGHT, 90)],
  ["public/icons/icon-512.png", 512, ground + mark(LIGHT, 62)],
  ["public/icons/icon-192.png", 192, ground + mark(LIGHT, 62)],
  ["public/icons/maskable-512.png", 512, ground + mark(LIGHT, 50)],
  ["public/icons/apple-touch-icon.png", 180, ground + mark(LIGHT, 62)],
  ["public/icons/favicon-48.png", 48, ground + mark(LIGHT, 80, true)],
];

mkdirSync(out("assets/brand"), { recursive: true });
mkdirSync(out("public/icons"), { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage();
for (const [file, pixels, drawing] of images) {
  await page.setViewportSize({ width: pixels, height: pixels });
  await page.setContent(`<style>*{margin:0}svg{display:block}</style><svg xmlns="http://www.w3.org/2000/svg" width="${pixels}" height="${pixels}" viewBox="0 0 100 100">${drawing}</svg>`);
  await page.screenshot({ path: out(file), omitBackground: true });
}
await browser.close();
