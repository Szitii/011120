import { useSkin } from "../theme/SkinProvider";
import { memo, useEffect, useRef, useState } from "react";
import { Platform, Text, View, type ImageStyle, type StyleProp } from "react-native";
import { DewdropLoader } from "../components/DewdropLoader";
import { Image } from "expo-image";
import Ionicons from "@expo/vector-icons/Ionicons";
import { findMedia } from "../album/mediaFiles";
import { useConnectionIssue } from "../state/useConnectionIssue";
import { CommunityButton } from "../components/kit";

type MediaSource = { uri: string; headers: Record<string, string> };
export type MediaResolver = (path: string) => Promise<MediaSource | undefined>;

const resolvedMediaCache = new Map<string, MediaSource & { cacheKey: string }>();
let mediaEpoch = 0;
export function clearPostMedia(postId?: string) {
  mediaEpoch++;
  if (!postId) resolvedMediaCache.clear();
  else for (const key of resolvedMediaCache.keys()) {
    if (JSON.parse(key)[1] === postId) resolvedMediaCache.delete(key);
  }
}

function cachedMedia(key: string) {
  const hit = resolvedMediaCache.get(key);
  if (hit) {
    resolvedMediaCache.delete(key);
    resolvedMediaCache.set(key, hit);
  }
  return hit;
}

const IMAGE_RETRY_MS = 4_000;

export const AuthPostImage = memo(function AuthPostImage({
  path,
  alt,
  postId,
  publicMedia,
  resolveMedia,
  style,
  contentFit = "cover",
  cacheScope,
  draggable,
  retryable = false,
  onLoadStateChange,
}: {
  path: string;
  alt: string | null;
  postId: string;
  publicMedia: boolean;
  resolveMedia?: MediaResolver;
  style: StyleProp<ImageStyle>;
  contentFit?: "cover" | "contain";
  cacheScope?: string;
  draggable?: boolean;
  retryable?: boolean;
  onLoadStateChange?: (ready: boolean) => void;
}) {
  const { ui } = useSkin();
  const cacheKey = JSON.stringify([cacheScope, postId, path, publicMedia]);
  const [attempt, retry] = useState(0);
  const kept = useRef(false);
  const requestKey = JSON.stringify([cacheKey, attempt]);
  const [resolved, setResolved] = useState<{ key: string; source?: MediaSource & { cacheKey: string } } | undefined>(() => {
    const cached = cachedMedia(cacheKey);
    return cached ? { key: requestKey, source: cached } : undefined;
  });

  useEffect(() => {
    let active = true;
    let objectUrl: string | undefined;
    const epoch = mediaEpoch;
    function remember(source: MediaSource & { cacheKey: string }) {
      if (epoch !== mediaEpoch) return;
      resolvedMediaCache.set(cacheKey, source);
      if (resolvedMediaCache.size > 200) resolvedMediaCache.delete(resolvedMediaCache.keys().next().value!);
    }
    if (attempt === 0) {
      const cached = cachedMedia(cacheKey);
      kept.current = Boolean(cached);
      if (cached) {
        setResolved({ key: requestKey, source: cached });
        onLoadStateChange?.(true);
        return;
      }
    } else {
      resolvedMediaCache.delete(cacheKey);
    }
    if (path.startsWith("post-")) {
      void findMedia(path).then(localUri => {
        if (!active) {
          if (Platform.OS === "web" && localUri) URL.revokeObjectURL(localUri);
          return;
        }
        if (localUri) {
          if (Platform.OS === "web") objectUrl = localUri;
          const src = { uri: localUri, headers: {}, cacheKey };
          if (Platform.OS !== "web") remember(src);
          setResolved({ key: requestKey, source: src });
          onLoadStateChange?.(true);
        } else {
          setResolved({ key: requestKey });
          onLoadStateChange?.(false);
        }
      }).catch(() => {
        if (active) {
          setResolved({ key: requestKey });
          onLoadStateChange?.(false);
        }
      });
      return () => {
        active = false;
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      };
    }
    if (!resolveMedia) {
      setResolved({ key: requestKey });
      onLoadStateChange?.(false);
      return;
    }
    void resolveMedia(path).then(source => {
      if (!active) return;
      const src = source && { ...source, cacheKey };
      if (src) remember(src);
      setResolved({ key: requestKey, source: src });
      onLoadStateChange?.(Boolean(src));
    }).catch(() => {
      if (active) {
        setResolved({ key: requestKey });
        onLoadStateChange?.(false);
      }
    });
    return () => { active = false; };
  }, [attempt, cacheKey, path, resolveMedia, requestKey, onLoadStateChange]);

  const current = resolved?.key === requestKey ? resolved : undefined;
  const failed = Boolean(current && !current.source);
  const offline = useConnectionIssue();
  const wasOffline = useRef(offline);
  const retriedFor = useRef("");
  useEffect(() => {
    const recovered = wasOffline.current && !offline;
    wasOffline.current = offline;
    if (!failed || offline) return;
    if (recovered) return retry(value => value + 1);
    // Once by itself, and only once: a picture that was deleted is not asked for again and again.
    if (retriedFor.current === cacheKey) return;
    const timer = setTimeout(() => {
      retriedFor.current = cacheKey;
      retry(value => value + 1);
    }, IMAGE_RETRY_MS);
    return () => clearTimeout(timer);
  }, [cacheKey, failed, offline]);
  if (current && !current.source) {
    return (
      <View style={[{ backgroundColor: ui.background[0], alignItems: "center", justifyContent: "center" }, style]}>
        {retryable ? <>
          <Text accessibilityRole="alert" style={{ color: ui.ink }}>图片加载失败</Text>
          <CommunityButton label="重试加载图片" onPress={() => retry(value => value + 1)} />
        </> : <Ionicons name="image-outline" size={20} color={ui.muted} />}
      </View>
    );
  }
  if (!current?.source) {
    return <View style={[{ backgroundColor: ui.background[0], justifyContent: "center" }, style]}>
      {retryable && <DewdropLoader size="sm" accessibilityLabel="正在加载图片" />}
    </View>;
  }
  return (
    <Image
      key={requestKey}
      source={current.source}
      recyclingKey={postId}
      cachePolicy={attempt > 0 ? "none" : publicMedia ? "memory-disk" : "memory"}
      transition={0}
      accessibilityLabel={alt ?? "动态图片"}
      contentFit={contentFit}
      draggable={draggable}
      style={[{ backgroundColor: ui.accentWash }, style]}
      onError={() => {
        resolvedMediaCache.delete(cacheKey);
        // What was kept carries a sign-in that runs out after an hour: ask once more with a fresh one.
        if (kept.current) {
          kept.current = false;
          retry(value => value + 1);
          return;
        }
        onLoadStateChange?.(false);
        setResolved(previous => previous === current ? { key: requestKey } : previous);
      }}
    />
  );
});
