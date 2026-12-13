import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Animated, Keyboard, PanResponder, Platform, StyleSheet, Text, View } from "react-native";
import * as Library from "expo-media-library/legacy";
import * as Picker from "expo-image-picker";
import Ionicons from "@expo/vector-icons/Ionicons";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { PressableScale } from "../components/PressableScale";
import type { HomeScope } from "../home/keys";
import { CHROME, RADIUS, SPACING } from "../theme/layoutTokens";
import { useReducedMotion } from "../theme/motionTokens";
import { useSkin } from "../theme/SkinProvider";
import { addAlbumPhoto } from "./store";
import { matchingScreenshot, CAPTURE_WINDOW_MS } from "./screenshot";

async function findCapture(at: number) {
  if (Platform.OS !== "ios") return;
  const perm = await Library.getPermissionsAsync(false);
  if (!perm.granted || perm.accessPrivileges !== "all") return;
  const page = await Library.getAssetsAsync({
    first: 2, mediaType: "photo", mediaSubtypes: "screenshot",
    createdAfter: at - CAPTURE_WINDOW_MS, createdBefore: at + CAPTURE_WINDOW_MS,
  });
  const match = matchingScreenshot(page.assets, at);
  if (!match || page.hasNextPage) return;
  const info = await Library.getAssetInfoAsync(match, { shouldDownloadFromNetwork: false });
  if (info.localUri) return { uri: info.localUri, fileName: match.filename };
}

type Status = "ask" | "saving" | "saved" | "failed";

export function ScreenCaptureSaveToast({ scope, capturedAt, name, forcePicker, onDismiss }: {
  scope: HomeScope; capturedAt: number; name: string; forcePicker: boolean; onDismiss: () => void;
}) {
  const { ui, skin } = useSkin();
  const reduced = useReducedMotion();
  const [status, setStatus] = useState<Status>("ask");
  const [height, setHeight] = useState(Keyboard.metrics()?.height ?? 0);
  const [opacity] = useState(() => new Animated.Value(1));
  const live = useRef(true);
  const locked = useRef(false);
  const dismiss = useCallback(() => {
    if (locked.current) return;
    locked.current = true;
    if (reduced) return onDismiss();
    Animated.timing(opacity, { toValue: 0, duration: 160, useNativeDriver: true })
      .start(({ finished }) => { if (finished && live.current) onDismiss(); });
  }, [opacity, onDismiss, reduced]);

  useEffect(() => {
    live.current = true;
    const show = Keyboard.addListener("keyboardDidShow", event => setHeight(event.endCoordinates.height));
    const hide = Keyboard.addListener("keyboardDidHide", () => setHeight(0));
    return () => { live.current = false; show.remove(); hide.remove(); opacity.stopAnimation(); };
  }, [opacity]);
  useEffect(() => {
    if (status === "saving") return;
    const timer = setTimeout(dismiss, status === "saved" ? 1200 : 4500);
    return () => clearTimeout(timer);
  }, [status, dismiss]);
  const swipe = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => g.dx > 10 && g.dx > Math.abs(g.dy),
    onPanResponderRelease: (_, g) => { if (g.dx > 28 || g.vx > 0.4) dismiss(); },
  }), [dismiss]);

  async function save() {
    if (locked.current || status === "saved") return;
    locked.current = true;
    setStatus("saving");
    try {
      const match = forcePicker ? undefined : await findCapture(capturedAt).catch(() => undefined);
      if (!live.current) return;
      const picked = match ? undefined : await Picker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 1 });
      if (!live.current) return;
      const photo = match ?? picked?.assets?.[0];
      if (!photo) return onDismiss();
      await addAlbumPhoto(scope, "local_photo", photo.uri, photo.fileName?.split(".").pop() ?? "png");
      if (live.current) setStatus("saved");
    } catch {
      if (live.current) setStatus("failed");
    } finally {
      locked.current = false;
    }
  }

  const label = { ask: "存入小家相册？", saving: "正在存入…", saved: "已存入相册", failed: "保存失败，点此重试" }[status];
  return <Animated.View {...swipe.panHandlers} style={[styles.wrap, {
    opacity, bottom: Math.max(CHROME.scrollBottomClearance, height + SPACING.gridGap),
  }]}>
    <PressableScale accessibilityRole="button" accessibilityLabel={label + name} haptic="selection"
      disabled={status === "saving" || status === "saved"} onPress={() => void save()} contentStyle={styles.pill}>
      <LiquidGlassSurface glass tint={skin.isDark ? "dark" : "light"} variant="capsule"
        borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
      <Ionicons name={status === "saved" ? "checkmark" : "images-outline"} size={18} color={ui.accentInk} />
      <View style={styles.copy} accessibilityLiveRegion="polite">
        <Text style={[styles.label, { color: ui.ink }]}>{label}</Text>
        <Text numberOfLines={1} style={[styles.name, { color: ui.muted }]}>{name}</Text>
      </View>
    </PressableScale>
  </Animated.View>;
}

const styles = StyleSheet.create({
  wrap: { position: "absolute", right: SPACING.screenInset, maxWidth: "80%", zIndex: 45 },
  pill: { minHeight: 44, paddingHorizontal: SPACING.screenInset, paddingVertical: SPACING.concentricPadding,
    flexDirection: "row", gap: SPACING.concentricPadding, alignItems: "center", borderRadius: RADIUS.pill },
  copy: { flexShrink: 1 },
  label: { fontSize: 14, fontWeight: "600" },
  name: { fontSize: 12 },
});
