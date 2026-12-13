import { createContext } from "react";
import type { ImageSourcePropType } from "react-native";

type AvatarRole = "owner" | "companion";
type ReadAvatar = (path: string, signal: AbortSignal) => Promise<Blob>;
export const AvatarReadContext = createContext<{ scope: string; read: ReadAvatar } | null>(null);

export const avatarPresets = [
  { value: "preset:pixel_long_hair", label: "长发像素", image: require("../../assets/avatar-owner-pixel.png") },
  { value: "preset:pixel_short_hair", label: "短发像素", image: require("../../assets/avatar-companion-pixel.png") },
] as const;

export const pixelAvatars: Record<AvatarRole, ImageSourcePropType> = {
  owner: avatarPresets[0].image,
  companion: avatarPresets[1].image,
};

const MAX_AVATAR_CACHE = 64;
export const resolvedAvatarCache = new Map<string, string>();
const inflightAvatarReads = new Map<string, Promise<string | undefined>>();

export function rememberAvatar(cacheKey: string, dataUri: string): void {
  if (resolvedAvatarCache.has(cacheKey)) resolvedAvatarCache.delete(cacheKey);
  resolvedAvatarCache.set(cacheKey, dataUri);
  if (resolvedAvatarCache.size > MAX_AVATAR_CACHE) {
    const oldest = resolvedAvatarCache.keys().next().value;
    if (oldest) resolvedAvatarCache.delete(oldest);
  }
}

function blobToDataUri(blob: Blob): Promise<string | undefined> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : undefined);
    reader.onerror = () => resolve(undefined);
    reader.readAsDataURL(blob);
  });
}

export function loadCachedAvatar(cacheKey: string, path: string, read: ReadAvatar): Promise<string | undefined> {
  const existing = inflightAvatarReads.get(cacheKey);
  if (existing) return existing;
  const controller = new AbortController();
  const promise = read(path, controller.signal)
    .then((blob) => blobToDataUri(blob))
    .then((dataUri) => {
      if (dataUri) rememberAvatar(cacheKey, dataUri);
      return dataUri;
    })
    .catch(() => undefined)
    .finally(() => {
      if (inflightAvatarReads.get(cacheKey) === promise) inflightAvatarReads.delete(cacheKey);
    });
  inflightAvatarReads.set(cacheKey, promise);
  return promise;
}
