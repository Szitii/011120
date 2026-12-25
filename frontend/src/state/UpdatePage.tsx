import { useEffect, useState } from "react";
import { BackHandler, Platform, StyleSheet, View } from "react-native";
import { APP_VERSION } from "../app-version";
import { AmbientBackdrop } from "../components/AmbientBackdrop";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { needsAppUpdate } from "../settings/version";

/**
 * The operators can name the oldest version that still works as it should (MIN_APP_VERSION on the server).
 * An older app says so on a page of its own when it opens. It can be put aside until the next time: the
 * server answers old versions too, and an update may not be possible right now.
 */
export function UpdatePage({ minimum }: { minimum?: string }) {
  const [aside, setAside] = useState(false);
  const shown = !aside && needsAppUpdate(APP_VERSION, minimum);
  // Back puts it aside. Without this it would go back on the page underneath, unseen. Said anew each time the app is
  // drawn: a notice that was tapped changes that page, and with it who is asked first.
  useEffect(() => {
    if (!shown) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => { setAside(true); return true; });
    return () => back.remove();
  });
  if (!shown) return null;
  const web = Platform.OS === "web";
  return <View accessibilityViewIsModal style={styles.page}>
    <AmbientBackdrop />
    <GlassEmptyState icon="arrow-up-circle-outline" title="请更新家机社区"
      subtitle={`现在是 ${APP_VERSION}，需要 ${minimum} 或更高版本。${web ? "刷新页面就能用上新版本。"
        : "请到安装它的地方（TestFlight 或应用商店）更新。"}旧版本的部分功能可能不正常。`}
      actionLabel={web ? "刷新页面" : undefined} onAction={web ? () => window.location.reload() : undefined}
      secondaryActionLabel="这次先继续用" onSecondaryAction={() => setAside(true)} />
  </View>;
}

const styles = StyleSheet.create({
  page: { ...StyleSheet.absoluteFill, zIndex: 100, justifyContent: "center" },
});
