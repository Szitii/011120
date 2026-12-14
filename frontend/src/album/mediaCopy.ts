type Destination = { readonly exists: boolean; readonly size: number; delete(): void };

// Only a complete file can be published to the album index. Never start the
// legacy copy while the primary native writer still owns the destination.
export async function copyAlbumFile(dest: Destination, copy: () => Promise<void>,
  fallback: () => Promise<void>, sourceSize?: number) {
  const complete = () => dest.exists && dest.size > 0 && (!sourceSize || dest.size === sourceSize);
  try {
    await copy();
    if (complete()) return;
  } catch {
    // Some provider URIs are only supported by the legacy API.
  }
  if (dest.exists) dest.delete();
  await fallback();
  if (!complete()) throw Error("相册文件未完整写入");
}
