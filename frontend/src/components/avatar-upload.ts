export const MAX_AVATAR_BYTES = 1024 * 1024;
const AVATAR_FILE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(?:jpg|png|webp)$/;
const AVATAR_CONTENT_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export function avatarObjectPath(avatar?: string | null): string | undefined {
  if (!avatar?.startsWith("upload:")) return;
  const file = avatar.slice("upload:".length);
  if (AVATAR_FILE.test(file)) return `avatar/${file}`;
}

export function avatarImageType(value: string | null): string | undefined {
  const mime = value?.split(";")[0].trim().toLowerCase();
  if (mime && AVATAR_CONTENT_TYPES.has(mime)) return mime;
}

export function avatarCrop(width: number, height: number) {
  const edge = Math.min(width, height);
  return {
    originX: Math.floor((width - edge) / 2),
    originY: Math.floor((height - edge) / 2),
    width: edge,
    height: edge,
  };
}

export type AvatarStorage = {
  uploadPostMedia(path: string, bytes: ArrayBuffer, contentType: string): Promise<void>;
  deletePostMedia(path: string): Promise<void>;
};
type AvatarWrite = {
  previous?: string | null;
  bind(avatar: string | null): Promise<void>;
  storage?: AvatarStorage;
};

export async function writeAvatar(
  options: AvatarWrite,
  selection: string | null | { file: string; bytes: ArrayBuffer },
): Promise<boolean> {
  const { previous, bind, storage } = options;
  let avatar: string | null;
  let staged: string | undefined;
  if (typeof selection === "object" && selection !== null) {
    const { file, bytes } = selection;
    avatar = `upload:${file}`;
    staged = avatarObjectPath(avatar);
    if (!storage || !staged || !file.endsWith(".jpg") || !bytes.byteLength || bytes.byteLength > MAX_AVATAR_BYTES) {
      throw new Error("Invalid avatar upload.");
    }
    await storage.uploadPostMedia(staged, bytes, "image/jpeg");
  } else {
    avatar = selection;
  }

  try {
    await bind(avatar);
  } catch (error) {
    // Storage will refuse deletion if binding succeeded but its response was lost.
    if (staged && storage) await storage.deletePostMedia(staged).catch(() => undefined);
    throw error;
  }

  const old = avatarObjectPath(previous);
  if (!old || previous === avatar || !storage) return true;
  // Cleanup failure must not turn a confirmed avatar change into a failed save.
  return storage.deletePostMedia(old).then(() => true, () => false);
}
