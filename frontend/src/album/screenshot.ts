type Photo = { creationTime: number; mediaSubtypes?: readonly string[] };

export const CAPTURE_WINDOW_MS = 3000;

export function matchingScreenshot<T extends Photo>(photos: readonly T[], at: number): T | undefined {
  const matches = photos.filter(photo => photo.mediaSubtypes?.includes("screenshot")
    && Math.abs(photo.creationTime - at) <= CAPTURE_WINDOW_MS);
  return matches.length === 1 ? matches[0] : undefined;
}

// A resized Android window may already exclude the keyboard.
export function captureBottom(viewHeight: number, keyboardTop: number | undefined, clearance: number, pillHeight: number) {
  const overlap = Math.max(0, viewHeight - (keyboardTop ?? viewHeight));
  return Math.min(overlap + clearance, Math.max(0, viewHeight - pillHeight));
}
