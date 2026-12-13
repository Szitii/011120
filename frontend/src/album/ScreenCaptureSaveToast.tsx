import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Animated, PanResponder, Platform, StyleSheet, Text, View } from "react-native";
import { Image } from "expo-image";
import * as MediaLibrary from "expo-media-library";
import Ionicons from "@expo/vector-icons/Ionicons";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { PressableScale } from "../components/PressableScale";
import type { HomeScope } from "../home/keys";
import { RADIUS } from "../theme/layoutTokens";
import { useReducedMotion } from "../theme/motionTokens";
import { useSkin } from "../theme/SkinProvider";
import { addAlbumPhoto } from "./store";

export async function saveScreenshotToAlbum(scope: HomeScope, uri: string, extension = "png") {
  return addAlbumPhoto(scope, "local_photo", uri, extension);
}

/**
 * 右下角微型 Liquid Glass 截屏存相册胶囊：
 * - 固定右下角（right: 16，底部避开 Tab 栏），避免与 iOS 原生左下角截屏缩略图重叠
 * - 截屏时不弹权限框，仅用户点击「存入相册」后按需申请相册权限并保存最新一张截图
 * - 停留 4s 未点击自动淡出，支持向右轻滑关闭；存入成功后切换为 `✓ 已存入` 1.2s 淡出
 */
export function ScreenCaptureSaveToast({
  scope,
  visible,
  onSaved,
  onDismiss,
}: {
  scope?: HomeScope;
  visible: boolean;
  onSaved?: () => void;
  onDismiss: () => void;
}) {
  const { ui, skin } = useSkin();
  const reducedMotion = useReducedMotion();
  const opacity = useRef(new Animated.Value(0)).current;
  const translateX = useRef(new Animated.Value(0)).current;
  const [thumbUri, setThumbUri] = useState<string>();
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");
  const dismissing = useRef(false);

  const dismissNow = useCallback(() => {
    if (dismissing.current) return;
    dismissing.current = true;
    if (reducedMotion) {
      onDismiss();
      return;
    }
    Animated.timing(opacity, { toValue: 0, duration: 200, useNativeDriver: true }).start(() => onDismiss());
  }, [onDismiss, opacity, reducedMotion]);

  useEffect(() => {
    if (!visible) return;
    dismissing.current = false;
    setStatus("idle");
    setThumbUri(undefined);
    translateX.setValue(0);
    opacity.setValue(reducedMotion ? 1 : 0);
    if (!reducedMotion) {
      Animated.timing(opacity, { toValue: 1, duration: 180, useNativeDriver: true }).start();
    }

    // Check existing permission without prompting so we can show thumbnail if already authorized.
    if (Platform.OS !== "web") {
      void MediaLibrary.getPermissionsAsync(true).then(async perm => {
        if (!perm.granted) return;
        const page = await MediaLibrary.getAssetsAsync({
          first: 1,
          sortBy: ["creationTime"],
          mediaType: ["photo"],
        });
        const latest = page.assets[0];
        if (latest) {
          const info = await MediaLibrary.getAssetInfoAsync(latest);
          setThumbUri(info.localUri ?? latest.uri);
        }
      }).catch(() => undefined);
    }

    const timer = setTimeout(() => {
      if (status === "idle") dismissNow();
    }, 4000);
    return () => clearTimeout(timer);
  }, [visible]);

  const panResponder = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_evt, g) => Math.abs(g.dx) > 8 && Math.abs(g.dx) > Math.abs(g.dy),
    onPanResponderMove: (_evt, g) => {
      if (g.dx > 0) translateX.setValue(g.dx);
    },
    onPanResponderRelease: (_evt, g) => {
      if (g.dx > 28 || g.vx > 0.4) {
        dismissNow();
      } else {
        Animated.spring(translateX, { toValue: 0, useNativeDriver: true }).start();
      }
    },
  }), [dismissNow, translateX]);

  async function handleSave() {
    if (!scope || status !== "idle" || Platform.OS === "web") return;
    setStatus("saving");
    try {
      const perm = await MediaLibrary.requestPermissionsAsync();
      if (!perm.granted) {
        dismissNow();
        return;
      }
      const page = await MediaLibrary.getAssetsAsync({
        first: 1,
        sortBy: ["creationTime"],
        mediaType: ["photo"],
      });
      const latest = page.assets[0];
      if (!latest) {
        dismissNow();
        return;
      }
      const info = await MediaLibrary.getAssetInfoAsync(latest);
      const uri = info.localUri ?? latest.uri;
      const ext = latest.filename.split(".").at(-1) ?? "png";
      await saveScreenshotToAlbum(scope, uri, ext);
      setThumbUri(uri);
      setStatus("saved");
      onSaved?.();
      setTimeout(dismissNow, 1200);
    } catch {
      dismissNow();
    }
  }

  if (!visible || !scope || Platform.OS === "web") return null;

  return (
    <Animated.View
      style={[styles.wrap, { opacity, transform: [{ translateX }] }]}
      {...panResponder.panHandlers}
    >
      <PressableScale
        haptic="selection"
        accessibilityRole="button"
        accessibilityLabel="存入相册"
        disabled={status !== "idle"}
        onPress={() => void handleSave()}
        style={styles.pill}
        contentStyle={styles.pillInner}
      >
        <LiquidGlassSurface glass tint={skin.isDark ? "dark" : "light"} variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
        {thumbUri ? (
          <Image source={{ uri: thumbUri }} style={styles.thumb} contentFit="cover" transition={0} cachePolicy="memory-disk" />
        ) : (
          <View style={[styles.iconBox, { backgroundColor: ui.accentWash }]}>
            <Ionicons name={status === "saved" ? "checkmark" : "images-outline"} size={15} color={ui.accent} />
          </View>
        )}
        <Text style={[styles.label, { color: ui.ink }]}>
          {status === "saved" ? "✓ 已存入" : status === "saving" ? "存入中…" : "存入相册"}
        </Text>
      </PressableScale>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: "absolute",
    right: 16,
    bottom: 88,
    zIndex: 45,
  },
  pill: {
    minWidth: 132,
    height: 42,
    borderRadius: RADIUS.pill,
    overflow: "hidden",
  },
  pillInner: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingLeft: 8,
    paddingRight: 14,
  },
  thumb: {
    width: 26,
    height: 26,
    borderRadius: 6,
  },
  iconBox: {
    width: 26,
    height: 26,
    borderRadius: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  label: {
    fontSize: 13,
    fontWeight: "600",
  },
});
