import React from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import { PressableScale } from "./PressableScale";
import { ProgressiveBlurEdge } from "./ProgressiveBlurEdge";
import { PixelAvatar } from "./PixelAvatar";
import { CHROME, RADIUS } from "../theme/layoutTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { RootTab } from "../state/navigation";

export function AppHeader({
  routeIsRoot,
  homeAccessory,
  rootTab,
  identityTitle,
  isSampleCompanion,
  avatar,
  identityLoading,
  onBack,
  onIdentity,
  onOpenSettings,
}: {
  routeIsRoot: boolean;
  homeAccessory?: React.ReactNode;
  rootTab: RootTab;
  identityTitle: string;
  isSampleCompanion: boolean;
  avatar?: string | null;
  identityLoading: boolean;
  onBack: () => void;
  onIdentity: () => void;
  onOpenSettings: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const { skin, ui, typography } = useSkin();
  const ink = skin.id === "default" ? ui.ink : skin.colors.ink;

  return (
    <View style={styles.container}>
      <ProgressiveBlurEdge edge="top" height={72} style={styles.blurEdge} />
      <View style={styles.topBar}>
        {routeIsRoot ? (
          <PressableScale
            haptic="selection"
            onPress={onIdentity}
            style={styles.identityTriggerWrap}
            contentStyle={styles.identityTrigger}
            accessibilityRole="button"
            accessibilityLabel="切换当前身份"
            accessibilityHint={isSampleCompanion ? "当前为家机身份" : "当前为用户身份"}
          >
            <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.chip} style={StyleSheet.absoluteFill} />
            <PixelAvatar name={identityTitle} role={isSampleCompanion ? "companion" : "owner"} uri={avatar} size={28} />
            <Text style={[typography.caption, styles.brand, { color: ink }]} numberOfLines={1}>
              {isSampleCompanion ? "AI 家机" : "用户身份"} · {identityTitle}
            </Text>
            <Text style={[styles.chevron, { color: ui.secondaryIcon }]}>⌄</Text>
          </PressableScale>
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
            <Ionicons name="chevron-back" size={19} color={ink} />
          </PressableScale>
        )}

        <View style={styles.headerRight}>
          {routeIsRoot && rootTab === "home" && homeAccessory}
          {routeIsRoot && rootTab === "my" && (
            <PressableScale
              haptic="impactLight"
              onPress={onOpenSettings}
              style={styles.headerIconBtn}
              contentStyle={styles.headerIconInner}
              accessibilityRole="button"
              accessibilityLabel="打开设置"
            >
              <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.chip} style={StyleSheet.absoluteFill} />
              <Ionicons name="settings-outline" size={19} color={ink} />
            </PressableScale>
          )}
          {identityLoading && <ActivityIndicator size="small" />}
        </View>
      </View>
    </View>
  );
}

const createStyles = () => StyleSheet.create({
  container: {
    zIndex: 20,
  },
  blurEdge: {
    zIndex: 0,
  },
  topBar: {
    zIndex: 1,
    minHeight: 58,
    paddingHorizontal: CHROME.screenInset,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  identityTriggerWrap: {
    minWidth: 0,
    flexShrink: 1,
    marginRight: 12,
    borderRadius: RADIUS.chip,
    backgroundColor: "transparent",
  },
  identityTrigger: {
    minWidth: 0,
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 10,
    borderRadius: RADIUS.chip,
    backgroundColor: "transparent",
  },
  brand: {
    flexShrink: 1,
    fontWeight: "700",
    letterSpacing: -0.2,
  },
  chevron: {
    fontSize: 15,
    marginTop: -3,
  },
  headerRight: {
    maxWidth: "50%",
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  headerIconBtn: {
    width: 44,
    height: 44,
    borderRadius: RADIUS.chip,
    backgroundColor: "transparent",
  },
  headerIconInner: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: RADIUS.chip,
    backgroundColor: "transparent",
  },
});
