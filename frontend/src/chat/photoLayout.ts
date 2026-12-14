// Fit each photo independently. Bound tall screenshots without cropping them.
const MAX_WIDTH = 196;
const MAX_HEIGHT = 272;

export function chatPhotoFrame(width: number | null, height: number | null) {
  const aspectRatio = width && height && width > 0 && height > 0 &&
    Number.isFinite(width) && Number.isFinite(height) ? width / height : 1;
  return { width: Math.min(MAX_WIDTH, MAX_HEIGHT * aspectRatio), aspectRatio };
}
