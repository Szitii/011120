import { Asset } from "expo-asset";
import { Directory, File, Paths } from "expo-file-system";
import { createContext, useEffect, useMemo, useState } from "react";
import { Platform, type ImageSourcePropType } from "react-native";
import { hasConnectionIssue, subscribeToConnectionStatus } from "../state/connection-status";
import { createAvatarCache } from "./avatar-cache";
import { MAX_AVATAR_BYTES } from "./avatar-upload";

type AvatarRole = "owner" | "companion";
type ReadAvatar = (path: string, signal: AbortSignal) => Promise<Blob>;
export const AvatarReadContext = createContext<{ scope: string; read: ReadAvatar } | null>(null);

const PRESET_AVATAR_FOLDER = "cw-preset-avatars-v1";
function presetFile(value: string) {
  const folder = new Directory(Paths.cache, PRESET_AVATAR_FOLDER);
  const filename = encodeURIComponent(value).replace(/~/g, "~7E").replace(/%/g, "~") + ".png";
  return new File(folder, filename);
}

// A numeric require can resolve to an HTTP URL on a development device.
// Materialize both PNGs onto disk once, including the default images used for null avatars.
function preset(value: string, label: string, moduleId: number) {
  let image: ImageSourcePropType = moduleId;
  function syncFromDisk() {
    if (Platform.OS === "web" || image !== moduleId) return false;
    try {
      const cached = presetFile(value);
      if (cached.exists && cached.size > 0) {
        image = { uri: cached.uri };
        return true;
      }
    } catch { /* Fall back to moduleId until online download succeeds. */ }
    return false;
  }
  return {
    value, label,
    get image() {
      syncFromDisk();
      return image;
    },
    async prepare() {
      if (Platform.OS === "web") return false;
      if (syncFromDisk()) return true;
      if (image !== moduleId) return false;
      const asset = Asset.fromModule(moduleId);
      if (!asset.localUri?.startsWith("file:")) {
        if (!/^https?:/.test(asset.uri)) return false;
        await asset.downloadAsync();
      }
      if (!asset.localUri?.startsWith("file:")) return false;
      const dest = presetFile(value);
      try {
        dest.parentDirectory.create({ idempotent: true, intermediates: true });
        const source = new File(asset.localUri);
        if (!source.exists || source.size <= 0) return false;
        const temp = new File(dest.parentDirectory, dest.name + ".part");
        if (temp.exists) temp.delete();
        source.copy(temp);
        await temp.move(dest, { overwrite: true });
        image = { uri: dest.uri };
      } catch {
        image = { uri: asset.localUri };
      }
      return true;
    },
  };
}
export const avatarPresets = [
  preset("preset:pixel_long_hair", "长发像素", require("../../assets/avatar-owner-pixel.png")),
  preset("preset:pixel_short_hair", "短发像素", require("../../assets/avatar-companion-pixel.png")),
] as const;

export const pixelAvatars: Record<AvatarRole, ImageSourcePropType> = {
  get owner() { return avatarPresets[0].image; },
  get companion() { return avatarPresets[1].image; },
};

export function useAvatarReader(owner: string | undefined, viewer: string, read?: ReadAvatar) {
  const [revision, refresh] = useState(0);
  useEffect(() => {
    let live = true;
    const prepare = async (reconnected: boolean) => {
      const results = await Promise.allSettled(avatarPresets.map(item => item.prepare()));
      if (live && (reconnected || results.some(result => result.status === "fulfilled" && result.value))) {
        refresh(previous => previous + 1);
      }
    };
    void prepare(false);
    const unsubscribe = subscribeToConnectionStatus(() => {
      if (!hasConnectionIssue()) void prepare(true);
    });
    return () => { live = false; unsubscribe(); };
  }, []);
  // Recheck failed reads on reconnect without changing the account's cache key.
  return useMemo(() => owner && read ? { scope: JSON.stringify([owner, viewer]), read, revision } : null,
    [owner, viewer, read, revision]);
}

const AVATAR_FOLDER = "cw-avatars-v1";
function avatarFile(key: string) {
  const folder = new Directory(Paths.cache, AVATAR_FOLDER);
  const filename = encodeURIComponent(key).replace(/~/g, "~7E").replace(/%/g, "~");
  return new File(folder, filename);
}

export const resolvedAvatarCache = createAvatarCache({
  lookup(key) {
    if (Platform.OS === "web") return;
    const file = avatarFile(key);
    if (file.exists && file.size > 0 && file.size <= MAX_AVATAR_BYTES) return file.uri;
  },
  async write(key, data) {
    if (Platform.OS === "web") return;
    const file = avatarFile(key);
    file.parentDirectory.create({ idempotent: true, intermediates: true });
    const temp = new File(file.parentDirectory, file.name + ".part");
    try {
      if (temp.exists) temp.delete();
      if (data.startsWith("file:")) {
        const source = new File(data);
        if (!source.exists || source.size <= 0 || source.size > MAX_AVATAR_BYTES) return;
        source.copy(temp);
        if (temp.size !== source.size) throw Error("Incomplete avatar");
      } else {
        const comma = data.indexOf(",");
        if (comma < 0) return;
        const bytes = data.slice(comma + 1).replace(/\s+/g, "");
        const expected = Math.floor(bytes.replace(/=+$/, "").length * 3 / 4);
        if (!expected || expected > MAX_AVATAR_BYTES) return;
        await temp.write(bytes, { encoding: "base64" });
        if (temp.size !== expected) throw Error("Incomplete avatar");
      }
      await temp.move(file, { overwrite: true });
      return file.uri;
    } catch (error) {
      if (temp.uri !== file.uri && temp.exists) temp.delete();
      throw error;
    }
  },
});

export async function clearAvatarImages() {
  resolvedAvatarCache.clear();
  const folder = new Directory(Paths.cache, AVATAR_FOLDER);
  if (folder.exists) folder.delete();
}

export function rememberAvatar(cacheKey: string, dataUri: string) {
  return resolvedAvatarCache.remember(cacheKey, dataUri);
}

export function loadCachedAvatar(cacheKey: string, path: string, read: ReadAvatar) {
  return resolvedAvatarCache.load(cacheKey, async () => {
    const blob = await read(path, new AbortController().signal);
    return new Promise<string | undefined>(resolve => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : undefined);
      reader.onerror = () => resolve(undefined);
      reader.readAsDataURL(blob);
    });
  });
}
