import { useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";
import { createContext, memo, useContext, useLayoutEffect, useMemo, useState } from "react";
import { Image, StyleSheet, View, type ImageSourcePropType } from "react-native";
import { Image as ExpoImage } from "expo-image";
import { avatarObjectPath } from "./avatar-upload";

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

export const PixelAvatar = memo(function PixelAvatar({
  name,
  role,
  uri,
  previewUri,
  size,
}: {
  name: string;
  role: AvatarRole;
  uri?: string | null;
  previewUri?: string;
  size: number;
}) {
  const styles = useThemedStyles(createStyles);
  const storage = useContext(AvatarReadContext);

  const radius = Math.round(size * 0.34);
  const frame = useMemo(() => ({ width: size, height: size, borderRadius: radius }), [radius, size]);
  const preset = uri?.startsWith("preset:") ? avatarPresets.find(option => option.value === uri) : undefined;
  const path = avatarObjectPath(uri);
  const cacheKey = path && storage ? `${storage.scope}:${path}` : undefined;
  const cached = cacheKey ? resolvedAvatarCache.get(cacheKey) : undefined;
  const showFallback = !previewUri && !cached;

  return (
    <View
      accessibilityLabel={name}
      style={[styles.frame, frame, role === "companion" && styles.companion]}
    >
      {showFallback && (
        <Image
          source={preset?.image ?? pixelAvatars[role]}
          style={styles.image}
          resizeMode="cover"
          fadeDuration={0}
        />
      )}
      {previewUri ? <AvatarImage key={previewUri} uri={previewUri} immediate />
        : cacheKey && path && storage ? (
          <AuthenticatedAvatar key={cacheKey} cacheKey={cacheKey} path={path} read={storage.read}
            fallbackSource={preset?.image ?? pixelAvatars[role]} />
        ) : null}
    </View>
  );
});

const AuthenticatedAvatar = memo(function AuthenticatedAvatar({
  cacheKey,
  path,
  read,
  fallbackSource,
}: {
  cacheKey: string;
  path: string;
  read: ReadAvatar;
  fallbackSource: ImageSourcePropType;
}) {
  const [uri, setUri] = useState<string | undefined>(() => resolvedAvatarCache.get(cacheKey));

  useLayoutEffect(() => {
    const hit = resolvedAvatarCache.get(cacheKey);
    if (hit) {
      setUri(hit);
      return;
    }
    let mounted = true;
    setUri(undefined);
    void loadCachedAvatar(cacheKey, path, read).then((resolved) => {
      if (mounted && resolved) setUri(resolved);
    });
    return () => {
      mounted = false;
    };
  }, [cacheKey, path, read]);

  if (!uri) return null;
  return <AvatarImage uri={uri} immediate fallbackSource={fallbackSource} />;
});

const AvatarImage = memo(function AvatarImage({
  uri,
  immediate = false,
  fallbackSource,
}: {
  uri: string;
  immediate?: boolean;
  fallbackSource?: ImageSourcePropType;
}) {
  const styles = useThemedStyles(createStyles);
  const isMemoryUri = immediate || uri.startsWith("data:") || uri.startsWith("blob:");
  const [ready, setReady] = useState(isMemoryUri);
  const [failed, setFailed] = useState(false);
  const source = useMemo(() => ({ uri }), [uri]);

  if (failed) {
    return fallbackSource ? (
      <Image source={fallbackSource} style={styles.image} resizeMode="cover" fadeDuration={0} />
    ) : null;
  }

  return (
    <ExpoImage
      source={source}
      style={[styles.remoteImage, { opacity: ready ? 1 : 0 }]}
      cachePolicy="memory-disk"
      contentFit="cover"
      transition={0}
      onLoad={() => setReady(true)}
      onError={() => setFailed(true)}
    />
  );
});

const createStyles = (ui: UiPalette) => StyleSheet.create({
  frame: {
    backgroundColor: ui.background[0],
    borderWidth: 1.5,
    borderColor: ui.highlight,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    shadowColor: ui.shadow,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 6,
    elevation: 1,
  },
  companion: {
    backgroundColor: ui.accentWash,
  },
  image: {
    width: "100%",
    height: "100%",
  },
  remoteImage: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
});
