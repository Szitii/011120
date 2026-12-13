import { memo, useContext, useLayoutEffect, useMemo, useState } from "react";
import { Image, PixelRatio, StyleSheet, View, type ImageSourcePropType } from "react-native";
import { Image as ExpoImage, type ImageRef } from "expo-image";
import { avatarSource } from "./avatar-source";
import { avatarObjectPath } from "./avatar-upload";
import {
  AvatarReadContext,
  avatarPresets,
  loadCachedAvatar,
  pixelAvatars,
  resolvedAvatarCache,
} from "./PixelAvatar";
import { useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";

type AvatarRole = "owner" | "companion";

/**
 * Module-level valid avatar URI cache keyed by stable entity/account ID.
 * Prevents falling back to default pixel avatars when a refresh or optimistic
 * update temporarily passes null, undefined, or an empty string.
 */
const validAvatarUriCache = new Map<string, string>();

function normalizeCachePath(rawUri: string): string {
  if (rawUri.startsWith("data:") || rawUri.startsWith("blob:")) {
    return rawUri.slice(0, 48);
  }
  return rawUri.split("?")[0] ?? rawUri;
}

function isUsableDirectUri(uri: string | null | undefined): uri is string {
  if (!uri) return false;
  const trimmed = uri.trim();
  if (!trimmed || trimmed.startsWith("preset:")) return false;
  return !avatarObjectPath(trimmed);
}

export const StableAvatar = memo(function StableAvatar({
  entityId,
  name,
  role,
  uri,
  previewUri,
  neutralFrame = false,
  size,
}: {
  entityId?: string;
  name: string;
  role: AvatarRole;
  uri?: string | null;
  previewUri?: string;
  neutralFrame?: boolean;
  size: number;
}) {
  const styles = useThemedStyles(createStyles);
  const storage = useContext(AvatarReadContext);

  const entityKey = `${storage?.scope ?? ""}:${role}:${entityId ?? "name:" + name}`;
  const radius = Math.round(size * 0.34);
  const frame = useMemo(() => ({ width: size, height: size, borderRadius: radius }), [radius, size]);

  const preset = uri?.startsWith("preset:") ? avatarPresets.find(option => option.value === uri) : undefined;
  const storagePath = avatarObjectPath(uri);
  const storageCacheKey = storagePath && storage ? `${storage.scope}:${storagePath}` : undefined;

  const [resolved, setResolved] = useState(() => {
    const hit = storageCacheKey && resolvedAvatarCache.get(storageCacheKey);
    return hit && storageCacheKey ? { key: storageCacheKey, uri: hit } : undefined;
  });

  useLayoutEffect(() => {
    if (!storageCacheKey || !storagePath || !storage || resolved?.key === storageCacheKey) return;
    const hit = resolvedAvatarCache.get(storageCacheKey);
    if (hit) {
      setResolved({ key: storageCacheKey, uri: hit });
      return;
    }
    let mounted = true;
    void loadCachedAvatar(storageCacheKey, storagePath, storage.read).then(uri => {
      if (mounted && uri) setResolved({ key: storageCacheKey, uri });
    });
    return () => { mounted = false; };
  }, [resolved?.key, storage, storageCacheKey, storagePath]);

  const syncHit = storageCacheKey ? resolvedAvatarCache.get(storageCacheKey) : undefined;
  const effectiveResolved = resolved?.key === storageCacheKey
    ? resolved
    : (syncHit && storageCacheKey ? { key: storageCacheKey, uri: syncHit } : undefined);

  const effectiveUri = avatarSource({
    preview: previewUri, direct: isUsableDirectUri(uri) ? uri.trim() : undefined,
    preset: !!preset, storageKey: storageCacheKey, resolved: effectiveResolved, cached: validAvatarUriCache.get(entityKey),
  });
  useLayoutEffect(() => {
    if (effectiveUri) validAvatarUriCache.set(entityKey, effectiveUri);
    else if (preset) validAvatarUriCache.delete(entityKey);
  }, [entityKey, effectiveUri, preset]);
  const fallbackSource: ImageSourcePropType = preset?.image ?? pixelAvatars[role];

  return (
    <View
      accessibilityLabel={name}
      style={[styles.frame, frame, !neutralFrame && role === "companion" && styles.companion]}
    >
      {neutralFrame ? (
        <ShareAvatarImage uri={effectiveUri} fallback={fallbackSource} size={size} />
      ) : effectiveUri ? (
        <StableExpoImage
          entityKey={storageCacheKey ?? entityKey}
          uri={effectiveUri}
          fallbackSource={fallbackSource}
        />
      ) : (
        <Image
          source={fallbackSource}
          style={styles.image}
          resizeMode="cover"
          fadeDuration={0}
        />
      )}
    </View>
  );
});

// A remounted sheet needs a decoded image on the first render, not just a cached URL.
const decoded = new Map<string | number, ImageRef>();
const warming = new Set<string | number>();
const MAX_SHARE_IMAGES = 64;

function ShareAvatarImage({ uri, fallback, size }: {
  uri?: string; fallback: ImageSourcePropType; size: number;
}) {
  const source = uri ?? (typeof fallback === "number" ? fallback : undefined);
  const hit = source !== undefined ? decoded.get(source) : undefined;
  useLayoutEffect(() => {
    if (source === undefined || hit || warming.has(source)) return;
    warming.add(source);
    const pixels = PixelRatio.getPixelSizeForLayoutSize(size);
    void ExpoImage.loadAsync(source, { maxWidth: pixels, maxHeight: pixels }).then(image => {
      decoded.set(source, image);
      if (decoded.size > MAX_SHARE_IMAGES) decoded.delete(decoded.keys().next().value!);
    }).catch(() => undefined).finally(() => warming.delete(source));
  }, [source, size, hit]);
  return <ExpoImage style={StyleSheet.absoluteFill} source={hit ?? source}
    placeholder={hit ? undefined : fallback as number} placeholderContentFit="cover" contentFit="cover"
    cachePolicy="memory-disk" priority="high" transition={0} />;
}

const StableExpoImage = memo(function StableExpoImage({
  entityKey,
  uri,
  fallbackSource,
}: {
  entityKey: string;
  uri: string;
  fallbackSource: ImageSourcePropType;
}) {
  const styles = useThemedStyles(createStyles);
  const [failedUri, setFailedUri] = useState<string>();

  const stableSource = useMemo(() => {
    const normalized = normalizeCachePath(uri);
    return {
      uri,
      cacheKey: `avatar:${entityKey}:${normalized}`,
    };
  }, [entityKey, uri]);

  if (failedUri === uri) {
    return (
      <Image
        source={fallbackSource}
        style={styles.image}
        resizeMode="cover"
        fadeDuration={0}
      />
    );
  }

  return (
    <ExpoImage
      source={stableSource}
      style={styles.remoteImage}
      cachePolicy="memory-disk"
      priority="high"
      contentFit="cover"
      transition={0}
      onError={() => setFailedUri(uri)}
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
