import { memo, useContext, useLayoutEffect, useMemo, useState } from "react";
import { Image, StyleSheet, View, type ImageSourcePropType } from "react-native";
import { Image as ExpoImage } from "expo-image";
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
  size,
}: {
  entityId?: string;
  name: string;
  role: AvatarRole;
  uri?: string | null;
  previewUri?: string;
  size: number;
}) {
  const styles = useThemedStyles(createStyles);
  const storage = useContext(AvatarReadContext);

  const entityKey = entityId ? `${role}:${entityId}` : `${role}:name:${name}`;
  const radius = Math.round(size * 0.34);
  const frame = useMemo(() => ({ width: size, height: size, borderRadius: radius }), [radius, size]);

  const preset = uri?.startsWith("preset:") ? avatarPresets.find(option => option.value === uri) : undefined;
  const storagePath = avatarObjectPath(uri);
  const storageCacheKey = storagePath && storage ? `${storage.scope}:${storagePath}` : undefined;

  const [resolvedStorageUri, setResolvedStorageUri] = useState<string | undefined>(() => {
    if (storageCacheKey) {
      const hit = resolvedAvatarCache.get(storageCacheKey);
      if (hit) {
        validAvatarUriCache.set(entityKey, hit);
        return hit;
      }
    }
    return undefined;
  });

  useLayoutEffect(() => {
    if (!storageCacheKey || !storagePath || !storage) return;
    const hit = resolvedAvatarCache.get(storageCacheKey);
    if (hit) {
      validAvatarUriCache.set(entityKey, hit);
      setResolvedStorageUri(hit);
      return;
    }
    let mounted = true;
    void loadCachedAvatar(storageCacheKey, storagePath, storage.read).then((resolved) => {
      if (!mounted || !resolved) return;
      validAvatarUriCache.set(entityKey, resolved);
      setResolvedStorageUri(resolved);
    });
    return () => {
      mounted = false;
    };
  }, [entityKey, storage, storageCacheKey, storagePath]);

  const directUri = isUsableDirectUri(uri) ? uri.trim() : undefined;
  if (previewUri) {
    validAvatarUriCache.set(entityKey, previewUri);
  } else if (directUri) {
    validAvatarUriCache.set(entityKey, directUri);
  } else if (resolvedStorageUri) {
    validAvatarUriCache.set(entityKey, resolvedStorageUri);
  }

  const effectiveUri = previewUri ?? directUri ?? resolvedStorageUri ?? validAvatarUriCache.get(entityKey);
  const fallbackSource: ImageSourcePropType = preset?.image ?? pixelAvatars[role];

  return (
    <View
      accessibilityLabel={name}
      style={[styles.frame, frame, role === "companion" && styles.companion]}
    >
      {effectiveUri ? (
        <StableExpoImage
          entityKey={entityKey}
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
