import { GlassPopover } from "./GlassPopover";
import { opticalIcon } from "./optical-icon";
import React, { useEffect, useRef } from "react";
import { Animated, Platform, StyleSheet, Text, View } from "react-native";
import { DewdropLoader } from "./DewdropLoader";
import Ionicons from "@expo/vector-icons/Ionicons";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import { concentricRadius, opticalCapsulePadding } from "./OpticalCapsule";
import { PressableScale } from "./PressableScale";
import { StableAvatar } from "./StableAvatar";
import { CHROME, RADIUS } from "../theme/layoutTokens";
import { motionTokens, useReducedMotion } from "../theme/motionTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { RootTab } from "../state/navigation";

export function AppHeader({
  routeIsRoot,
  worldTabs, onSearch, onCompose, onPlaza,
  messagesAccessory,
  rootTab,
  identityTitle,
  avatarIdentityKey,
  isSampleCompanion,
  avatar,
  identityLoading,
  onBack,
  onIdentity,
  onOpenSettings,
}: {
  routeIsRoot: boolean;
  worldTabs?: React.ReactNode;
  onSearch?: () => void;
  onCompose?: () => void;
  onPlaza?: () => void;
  messagesAccessory?: React.ReactNode;
  rootTab: RootTab;
  identityTitle: string;
  avatarIdentityKey: string;
  isSampleCompanion: boolean;
  avatar?: string | null;
  identityLoading: boolean;
  onBack: () => void;
  onIdentity: () => void;
  onOpenSettings?: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const [menuTop, setMenuTop] = React.useState<number>();
  const feed = !!worldTabs;
  const { skin, ui, typography } = useSkin();
  const reducedMotion = useReducedMotion();
  const ink = skin.id === "default" ? ui.ink : skin.colors.ink;
  const avatarScale = useRef(new Animated.Value(1)).current;
  const identityKey = `${isSampleCompanion ? "c" : "o"}:${identityTitle}`;
  const prevIdentityKey = useRef(identityKey);
  const capsuleRim = skin.isDark ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.72)";
  const identityPad = opticalCapsulePadding("trailingChevron", 12);
  const avatarBoxRadius = concentricRadius(RADIUS.chip, 4);

  const pulseAvatar = () => {
    if (reducedMotion) return;
    avatarScale.stopAnimation();
    avatarScale.setValue(0.94);
    Animated.spring(avatarScale, {
      toValue: 1,
      stiffness: motionTokens.cardSpring.stiffness,
      damping: motionTokens.cardSpring.damping,
      mass: motionTokens.cardSpring.mass,
      useNativeDriver: Platform.OS !== "web",
    }).start();
  };

  useEffect(() => {
    if (prevIdentityKey.current === identityKey) return;
    prevIdentityKey.current = identityKey;
    pulseAvatar();
  }, [identityKey, reducedMotion]);

  useEffect(() => () => avatarScale.stopAnimation(), [avatarScale]);

  return (
    <View style={styles.container}>
      <View style={[styles.topBar, feed && styles.feedBar]}>
        {routeIsRoot ? (
          <PressableScale
            variant="capsule"
            haptic="selection"
            onPress={() => {
              pulseAvatar();
              onIdentity();
            }}
            style={[
              styles.identityTriggerWrap,
              feed && styles.feedIdentity,
              {
                borderWidth: 0.5,
                borderColor: capsuleRim,
              },
            ]}
            contentStyle={[styles.identityTrigger, feed ? styles.feedPadding : identityPad]}
            accessibilityRole="button"
            accessibilityLabel={feed ? `切换账号，当前为${identityTitle}` : "切换账号"}
            accessibilityHint={isSampleCompanion ? "当前为家机账号" : "当前为我的账号"}
          >
            <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.chip} style={StyleSheet.absoluteFill} />
            <Animated.View style={{ transform: [{ scale: avatarScale }], borderRadius: avatarBoxRadius, overflow: "hidden" }}>
              <StableAvatar entityId={avatarIdentityKey} name={identityTitle} role={isSampleCompanion ? "companion" : "owner"} uri={avatar} size={28} />
            </Animated.View>
            {!feed && <Text style={[typography.caption, styles.brand, { color: ink }]} numberOfLines={1}>
              {identityTitle}
            </Text>}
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
          {feed && onCompose && onPlaza && <>
            <PressableScale variant="capsule" accessibilityRole="button" accessibilityLabel="发动态或前往创作广场"
              haptic="selection" onPress={({ nativeEvent: { pageY, locationY } }) => {
                const top = pageY - locationY;
                setMenuTop((Number.isFinite(top) ? top : CHROME.screenInset) + styles.feedIcon.height + CHROME.gridGap);
              }}
              contentStyle={styles.feedIcon}>
              <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
              <Ionicons name="add" size={23} color={ink} />
            </PressableScale>
            <GlassPopover visible={menuTop !== undefined} onClose={() => setMenuTop(undefined)}
              anchorStyle={{ top: menuTop, right: CHROME.screenInset }} items={[
                { key: "post", label: "发动态", icon: "create-outline", onPress: onCompose },
                { key: "plaza", label: "创作广场", icon: "grid-outline", onPress: onPlaza },
              ]} />
          </>}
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
          {!feed && identityLoading && <DewdropLoader size="sm" />}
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
    minHeight: 58,
    paddingTop: 4,
    paddingHorizontal: CHROME.screenInset,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  feedBar: { minHeight: 54, paddingTop: 0 },
  feedIdentity: { marginRight: 0, flexShrink: 0 },
  feedPadding: { paddingHorizontal: 8, gap: 4 },
  feedIcon: { width: 44, height: 44, borderRadius: RADIUS.pill, alignItems: "center", justifyContent: "center" },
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
