import { useLayoutEffect, useRef, useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { buildNativeShareOptions, extensionFromPath, getExportFeedback, isShareAbortError } from "../album/actions";
import { exportImageToLibrary } from "../album/mediaFiles";
import { randomUuidLower } from "../community/imagePrep";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { PressableScale } from "../components/PressableScale";
import { RADIUS, SPACING } from "../theme/layoutTokens";
import { useSkin } from "../theme/SkinProvider";

type Action = "save" | "share";

export function ChatPhotoActions({ uri, path, available }: {
  uri: string;
  path: string;
  available: () => boolean;
}) {
  const { ui } = useSkin();
  const [busy, setBusy] = useState<Action>();
  const [notice, setNotice] = useState("");
  const pending = useRef(false);
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  async function perform(action: Action) {
    const current = () => active.current && available();
    if (pending.current || !current()) return;
    pending.current = true;
    setBusy(action);
    setNotice("");
    try {
      const ext = extensionFromPath(path) ?? "jpg";
      if (Platform.OS === "web") {
        const link = document.createElement("a");
        link.href = uri;
        link.download = "photo." + ext;
        link.click();
        return;
      }
      const { File, Paths } = await import("expo-file-system");
      if (!current()) return;
      const file = new File(Paths.cache, `photo-${randomUuidLower()}.${ext}`);
      try {
        // Only export the bytes already shown in this viewer. Never share the storage URL.
        if (uri.startsWith("data:")) {
          const comma = uri.indexOf(",");
          if (comma < 0 || !uri.slice(0, comma).endsWith(";base64")) throw new Error("Invalid image");
          file.create();
          await file.write(uri.slice(comma + 1), { encoding: "base64" });
        } else if (uri.startsWith("file:")) {
          await new File(uri).copy(file);
        } else {
          throw new Error("Missing local image");
        }
        if (action === "save") {
          const result = await exportImageToLibrary(() => current() && file.exists ? file.uri : undefined);
          if (current()) setNotice(getExportFeedback(result, false)?.message ?? "");
        } else {
          const sharing = await import("expo-sharing");
          const supported = await sharing.isAvailableAsync();
          if (!current()) return;
          if (!supported) { setNotice("当前设备暂不支持分享图片。"); return; }
          await sharing.shareAsync(file.uri, buildNativeShareOptions({
            platform: Platform.OS === "ios" ? "ios" : "android", localPath: file.name, kind: "local_photo",
          }));
        }
      } finally {
        try { if (file.exists) file.delete(); } catch { /* OS cache cleanup remains available. */ }
      }
    } catch (error) {
      if (current() && !isShareAbortError(error)) {
        setNotice(action === "save" ? "未能保存图片，请重试。" : "未能分享图片，请重试。");
      }
    } finally {
      pending.current = false;
      if (active.current) setBusy(undefined);
    }
  }

  function capsule(action: Action) {
    const save = action === "save";
    const label = save ? (Platform.OS === "web" ? "下载" : "保存") : "分享";
    return <PressableScale haptic="selection" accessibilityRole="button" accessibilityLabel={label + "图片"}
      accessibilityState={{ busy: busy === action, disabled: !!busy }} disabled={!!busy}
      onPress={() => void perform(action)} contentStyle={styles.action}>
      <LiquidGlassSurface glass tint="dark" variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
      <Ionicons name={save ? "download-outline" : "share-outline"} size={18} color={ui.onDark} />
      <Text style={[styles.label, { color: ui.onDark }]}>{busy === action ? label + "中…" : label}</Text>
    </PressableScale>;
  }

  return <View style={styles.wrap}>
    {!!notice && <Text accessibilityLiveRegion="polite" style={{ color: ui.onDark }}>{notice}</Text>}
    <View style={styles.row}>{capsule("save")}{Platform.OS !== "web" && capsule("share")}</View>
  </View>;
}

const styles = StyleSheet.create({
  wrap: { padding: SPACING.screenInset, alignItems: "center", gap: SPACING.gridGap },
  row: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: SPACING.gridGap },
  action: {
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: SPACING.concentricPadding,
    minHeight: 44, paddingHorizontal: SPACING.sectionGap, paddingVertical: SPACING.concentricPadding,
  },
  label: { fontSize: 15, fontWeight: "600" },
});
