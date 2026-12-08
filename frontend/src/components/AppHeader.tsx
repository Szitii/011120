import React, { useEffect, useRef } from "react";
import { Animated, Platform, StyleSheet, Text, View } from "react-native";
import { DewdropLoader } from "./DewdropLoader";
import Ionicons from "@expo/vector-icons/Ionicons";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import { concentricRadius, opticalCapsulePadding } from "./OpticalCapsule";
import { PressableScale } from "./PressableScale";
import { PixelAvatar } from "./PixelAvatar";
import { StableAvatar } from "./StableAvatar";
import { CHROME, RADIUS } from "../theme/layoutTokens";
import { motionTokens, useReducedMotion } from "../theme/motionTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { RootTab } from "../state/navigation";

export function AppHeader({
  routeIsRoot,
  homeAccessory,
  worldAccessory,
  messagesAccessory,
  rootTab,
  identityTitle,
  avatarIdentityKey,
  isSampleCompanion,
  avatar,
  identityLoading,
  onBack,
  onIdentity,
  onOpenAppearance,
  onOpenSettings,
}: {
  routeIsRoot: boolean;
  homeAccessory?: React.ReactNode;
  worldAccessory?: React.ReactNode;
  messagesAccessory?: React.ReactNode;
  rootTab: RootTab;
  identityTitle: string;
  avatarIdentityKey: string;
  isSampleCompanion: boolean;
  avatar?: string | null;
  identityLoading: boolean;
  onBack: () => void;
  onIdentity: () => void;
  onOpenAppearance?: () => void;
  onOpenSettings: () => void;
}) {
  const styles = useThemedStyles(createStyles);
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
      <View style={styles.topBar}>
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
              {
                borderWidth: 0.5,
                borderColor: capsuleRim,
              },
            ]}
            contentStyle={[styles.identityTrigger, identityPad]}
            accessibilityRole="button"
            accessibilityLabel="切换账号"
            accessibilityHint={isSampleCompanion ? "当前为家机账号" : "当前为我的账号"}
          >
            <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.chip} style={StyleSheet.absoluteFill} />
            <Animated.View style={{ transform: [{ scale: avatarScale }], borderRadius: avatarBoxRadius, overflow: "hidden" }}>
              <StableAvatar entityId={avatarIdentityKey} name={identityTitle} role={isSampleCompanion ? "companion" : "owner"} uri={avatar} size={28} />
            </Animated.View>
            <Text style={[typography.caption, styles.brand, { color: ink }]} numberOfLines={1}>
              {identityTitle}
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
          {routeIsRoot && rootTab === "world" && worldAccessory}
          {routeIsRoot && rootTab === "messages" && messagesAccessory}
          {routeIsRoot && rootTab === "my" && (
            <>
              <PressableScale
                variant="capsule"
                haptic="impactLight"
                onPress={onOpenAppearance ?? onOpenSettings}
                style={[
                  styles.headerIconBtn,
                  {
                    borderWidth: 0.5,
                    borderColor: capsuleRim,
                  },
                ]}
                contentStyle={styles.headerIconInner}
                accessibilityRole="button"
                accessibilityLabel="外观与主题"
              >
                <LiquidGlassSurface glass variant="capsule" borderRadius={20} style={StyleSheet.absoluteFill} />
                <Ionicons name="color-palette-outline" size={18} color={ink} />
              </PressableScale>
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
            </>
          )}
          {identityLoading && <DewdropLoader size="sm" />}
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
