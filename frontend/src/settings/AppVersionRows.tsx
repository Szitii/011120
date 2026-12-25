import { useEffect, useState } from "react";
import { Platform, Text, View } from "react-native";
import Constants, { ExecutionEnvironment } from "expo-constants";
import { APP_VERSION } from "../app-version";
import { needsAppUpdate } from "../state/version";
import { useThemedStyles } from "../theme/SkinProvider";
import { createStyles } from "./styles";

/** Which app this is, which server it talks to, and whether that server wants a newer app. */
export function AppVersionRows({ serverVersion, minAppVersion }: { serverVersion?: string; minAppVersion?: string }) {
  const styles = useThemedStyles(createStyles);
  const isPreview = Platform.OS === "web" || Constants.appOwnership === "expo"
    || (Constants.executionEnvironment === ExecutionEnvironment.StoreClient && Constants.expoGoConfig !== null);
  const [nativeVersion, setNativeVersion] = useState<{ version?: string; build?: string }>();

  useEffect(() => {
    if (isPreview) return;
    let current = true;
    // Development clients built before this module was added can still open settings.
    void import("expo-application").then(application => {
      if (current) setNativeVersion({
        version: application.nativeApplicationVersion ?? undefined,
        build: application.nativeBuildVersion ?? undefined,
      });
    }).catch(() => {
      if (current) setNativeVersion({});
    });
    return () => { current = false; };
  }, [isPreview]);

  const appVersion = isPreview ? APP_VERSION : nativeVersion?.version;
  const versionFallback = nativeVersion === undefined ? "正在读取…" : "暂不可用";

  return <>
    <View style={styles.row}>
      <Text style={styles.rowLabel}>App 版本</Text>
      <Text selectable style={styles.rowValue}>{appVersion ?? versionFallback}</Text>
    </View>
    {!!serverVersion && (
      <>
        <View style={styles.insetDivider} />
        <View style={styles.row}>
          <Text style={styles.rowLabel}>服务器版本</Text>
          <Text selectable style={styles.rowValue}>{serverVersion}</Text>
        </View>
      </>
    )}
    {needsAppUpdate(appVersion, minAppVersion) && (
      <>
        <View style={styles.insetDivider} />
        <View style={styles.row}>
          <Text accessibilityLiveRegion="polite" style={styles.rowLabel}>请更新应用至 {minAppVersion} 或更高版本</Text>
        </View>
      </>
    )}
    {!!nativeVersion?.build && (
      <>
        <View style={styles.insetDivider} />
        <View style={styles.row}>
          <Text style={styles.rowLabel}>构建号</Text>
          <Text selectable style={styles.rowValue}>{nativeVersion.build}</Text>
        </View>
      </>
    )}
  </>;
}
