// Keep only one native decoder alive. Publish the batch once to avoid decoding
// previews on the UI thread while the next full camera asset is being opened.
export async function prepareBatch<T, U extends { revokePreview?: () => void }>(
  assets: readonly T[], limit: number, prepare: (asset: T) => Promise<U>, current: () => boolean,
) {
  const images: U[] = [];
  let rejected = assets.length > limit;
  for (const asset of assets.slice(0, limit)) {
    if (!current()) break;
    try {
      images.push(await prepare(asset));
    } catch {
      rejected = true;
    }
  }
  if (!current()) {
    for (const image of images) image.revokePreview?.();
    return;
  }
  return { images, rejected };
}
