import type { GlassRimStop } from "./skinTokens";

const RIM_WIDTH = 1;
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
  const inset = RIM_WIDTH / 2;
  const radius = Math.max(0, Math.min(borderRadius, width / 2, height / 2) - inset);
  const gradient = stops.map(([offset, color, opacity]) =>
    `<stop offset="${offset}" stop-color="${color}" stop-opacity="${opacity}"/>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <defs><linearGradient id="rim" x1="0%" y1="0%" x2="100%" y2="100%">${gradient}</linearGradient></defs>
    <rect x="${inset}" y="${inset}" width="${width - RIM_WIDTH}" height="${height - RIM_WIDTH}" rx="${radius}"
      fill="none" stroke="url(#rim)" stroke-width="${RIM_WIDTH}"/>
  </svg>`;
  return `data:image/svg+xml;base64,${encodeBase64(svg)}`;
}
