import type { GlassRimStop } from "./skinTokens";

const RIM_WIDTH = 0.75;
const RETINA_SCALE = 3;
const BASE64_DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

// Expo Image's Android data URL loader requires base64. The SVG only contains ASCII.
function encodeBase64(svg: string): string {
  let encoded = "";
  for (let index = 0; index < svg.length; index += 3) {
    const first = svg.charCodeAt(index);
    const second = svg.charCodeAt(index + 1) || 0;
    const third = svg.charCodeAt(index + 2) || 0;
    encoded += BASE64_DIGITS.charAt(first >> 2) + BASE64_DIGITS.charAt(((first & 3) << 4) | (second >> 4));
    encoded += index + 1 < svg.length ? BASE64_DIGITS.charAt(((second & 15) << 2) | (third >> 6)) : "=";
    encoded += index + 2 < svg.length ? BASE64_DIGITS.charAt(third & 63) : "=";
  }
  return encoded;
}

export function glassRimSource(width: number, height: number, borderRadius: number, stops: readonly GlassRimStop[]): string {
  const pxW = Math.max(1, Math.round(width * RETINA_SCALE));
  const pxH = Math.max(1, Math.round(height * RETINA_SCALE));
  const strokeW = RIM_WIDTH * RETINA_SCALE;
  const inset = strokeW / 2;
  const radius = Math.max(0, Math.min(borderRadius * RETINA_SCALE, pxW / 2, pxH / 2) - inset);
  const gradient = stops.map(([offset, color, opacity]) =>
    `<stop offset="${offset}" stop-color="${color}" stop-opacity="${opacity}"/>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${pxW}" height="${pxH}" viewBox="0 0 ${pxW} ${pxH}">
    <defs><linearGradient id="rim" x1="0%" y1="0%" x2="100%" y2="100%">${gradient}</linearGradient></defs>
    <rect x="${inset}" y="${inset}" width="${pxW - strokeW}" height="${pxH - strokeW}" rx="${radius}"
      fill="none" stroke="url(#rim)" stroke-width="${strokeW}"/>
  </svg>`;
  return `data:image/svg+xml;base64,${encodeBase64(svg)}`;
}
