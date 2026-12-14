import { opticalIcon } from "./optical-icon";
import React from "react";
import { StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import { PressableScale } from "./PressableScale";
import { CHROME, RADIUS } from "../theme/layoutTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { RootTab } from "../state/navigation";

export function AppHeader({
  routeIsRoot,
  worldTabs, onSearch, onCompose,
  messagesAccessory,
  rootTab,
  onBack,
  onOpenSettings,
}: {
  routeIsRoot: boolean;
  worldTabs?: React.ReactNode;
  onSearch?: () => void;
  onCompose?: () => void;
  messagesAccessory?: React.ReactNode;
  rootTab: RootTab;
  onBack: () => void;
  onOpenSettings?: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const feed = !!worldTabs;
  const { skin, ui } = useSkin();
  const ink = skin.id === "default" ? ui.ink : skin.colors.ink;
  const capsuleRim = skin.isDark ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.72)";

  return (
    <View style={styles.container}>
      <View style={[styles.topBar, feed && styles.feedBar]}>
        {routeIsRoot ? (
          feed ? (
            <View style={styles.feedLeftSlot} />
          ) : rootTab === "messages" ? (
            <Text accessibilityRole="header" style={[styles.pageTitle, { color: ink }]}>消息</Text>
          ) : (
            <View style={styles.headerIconBtn} />
          )
        ) : (
          <PressableScale
            haptic="selection"
            onPress={onBack}
            style={styles.headerIconBtn}
            contentStyle={styles.headerIconInner}
            accessibilityRole="button"
            accessibilityLabel="返回"
          >
            <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.chip} style={StyleSheet.absoluteFill} />
            <Ionicons name="chevron-back" size={19} style={opticalIcon("chevron-back", 19)} color={ink} />
          </PressableScale>
        )}

        {worldTabs}
        <View style={styles.headerRight}>
          {feed && onSearch && <PressableScale variant="capsule" accessibilityRole="button" accessibilityLabel="搜索社区"
            haptic="selection" onPress={onSearch} contentStyle={styles.feedIcon}>
            <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
            <Ionicons name="search-outline" size={19} color={ink} />
          </PressableScale>}
          {feed && onCompose && (
            <PressableScale variant="capsule" accessibilityRole="button" accessibilityLabel="发动态"
              haptic="selection" onPress={onCompose}
              contentStyle={styles.feedIcon}>
              <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
              <Ionicons name="add" size={23} color={ink} />
            </PressableScale>
          )}
          {routeIsRoot && rootTab === "messages" && messagesAccessory}
          {routeIsRoot && rootTab === "my" && (
            <PressableScale
              variant="capsule"
              haptic="impactLight"
              onPress={onOpenSettings}
              style={[
                styles.headerIconBtn,
                {
                  borderWidth: 0.5,
                  borderColor: capsuleRim,
                },
              ]}
              contentStyle={styles.headerIconInner}
              accessibilityRole="button"
              accessibilityLabel="打开设置"
            >
              <LiquidGlassSurface glass variant="capsule" borderRadius={20} style={StyleSheet.absoluteFill} />
              <Ionicons name="settings-outline" size={18} color={ink} />
            </PressableScale>
          )}
        </View>
      </View>
    </View>
  );
}

const createStyles = () => StyleSheet.create({
  container: {
    zIndex: 20,
    backgroundColor: "transparent",
  },
  topBar: {
    zIndex: 1,
    minHeight: 54,
    paddingTop: 4,
    paddingHorizontal: CHROME.screenInset,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  feedBar: { minHeight: 54, paddingTop: 4 },
  feedLeftSlot: { minWidth: 96, alignItems: "flex-start", justifyContent: "center" },
  feedIcon: { width: 44, height: 44, borderRadius: RADIUS.pill, alignItems: "center", justifyContent: "center" },
  pageTitle: { fontSize: 22, fontWeight: "700", letterSpacing: -0.3 },
  headerRight: {
    maxWidth: "50%",
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  headerIconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "transparent",
  },
  headerIconInner: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 20,
    backgroundColor: "transparent",
  },
});
