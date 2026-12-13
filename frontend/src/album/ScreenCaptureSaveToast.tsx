import { useEffect, useRef } from "react";
import { Animated, StyleSheet, Text, View } from "react-native";
import { Image } from "expo-image";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { PressableScale } from "../components/PressableScale";
import { RADIUS } from "../theme/layoutTokens";
import { useReducedMotion } from "../theme/motionTokens";
import { useSkin } from "../theme/SkinProvider";

import type { HomeScope } from "../home/keys";
import { addAlbumPhoto } from "./store";

/**
 * 截屏自动提示存相册写入接口（待项目安装 expo-screen-capture 后由监听回调直接调用）。
 */
export async function saveScreenshotToAlbum(scope: HomeScope, uri: string, extension = "png") {
  return addAlbumPhoto(scope, "local_photo", uri, extension);
}

/**
 * 截屏后 3 秒自动淡出的 Liquid Glass 悬浮提示条（待 expo-screen-capture 安装后挂载监听）。
 */
export function ScreenCaptureSaveToast({
  uri,
  visible,
  onSave,
  onDismiss,
}: {
  uri?: string;
  visible: boolean;
  onSave: () => void;
  onDismiss: () => void;
}) {
  const { ui, skin } = useSkin();
  const reducedMotion = useReducedMotion();
  const opacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!visible) return;
    opacity.setValue(reducedMotion ? 1 : 0);
    if (!reducedMotion) {
      Animated.timing(opacity, { toValue: 1, duration: 180, useNativeDriver: true }).start();
    }
    const timer = setTimeout(() => {
      if (reducedMotion) {
        onDismiss();
      } else {
        Animated.timing(opacity, { toValue: 0, duration: 220, useNativeDriver: true }).start(() => onDismiss());
      }
    }, 3000);
    return () => clearTimeout(timer);
  }, [visible, opacity, reducedMotion, onDismiss]);

  if (!visible || !uri) return null;

  return (
    <Animated.View style={[styles.wrap, { opacity }]}>
      <PressableScale
        haptic="selection"
        accessibilityRole="button"
        accessibilityLabel="存入相册"
        onPress={onSave}
        style={styles.pill}
        contentStyle={styles.pillInner}
      >
        <LiquidGlassSurface glass tint={skin.isDark ? "dark" : "light"} variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
        <Image source={{ uri }} style={styles.thumb} contentFit="cover" transition={0} cachePolicy="memory-disk" />
        <Text style={[styles.label, { color: ui.ink }]}>存入相册</Text>
      </PressableScale>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: "absolute",
    bottom: 24,
    alignSelf: "center",
    zIndex: 40,
  },
  pill: {
    borderRadius: RADIUS.pill,
    overflow: "hidden",
  },
  pillInner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 6,
    paddingLeft: 6,
    paddingRight: 14,
  },
  thumb: {
    width: 28,
    height: 28,
    borderRadius: 14,
  },
  label: {
    fontSize: 13.5,
    fontWeight: "600",
  },
});
