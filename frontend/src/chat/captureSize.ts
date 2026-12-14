// iOS view-shot takes points and allocates its renderer at the device scale.
// Stay within a 4 MP bitmap and a single texture, including on 3x displays.
export function captureSize(width: number, height: number, density: number, ios: boolean) {
  if (![width, height, density].every(n => Number.isFinite(n) && n > 0)) return;
  const scale = Math.min(density, 1080 / width, 7680 / height, Math.sqrt(4_000_000 / (width * height)));
  if (scale < 1) return;
  const divisor = ios ? density : 1;
  return { width: Math.floor(width * scale / divisor), height: Math.floor(height * scale / divisor) };
}

export function captureFileUri(path: string) {
  return path.startsWith("/") ? "file://" + path : path;
}
