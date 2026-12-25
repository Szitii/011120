import { useSkin } from "../../theme/SkinProvider";
import { useEffect, useRef, useState } from "react";
import { Animated, Easing, Platform, StyleSheet, Text, View } from "react-native";
import { opticalCapsulePadding } from "../../components/OpticalCapsule";
import Ionicons from "@expo/vector-icons/Ionicons";
import { LiquidGlassSurface } from "../../components/LiquidGlassSurface";
import { PressableScale } from "../../components/PressableScale";
import { RADIUS, SOFT_SURFACE_SHADOW } from "../../theme/layoutTokens";

export function ReturnToLatestPill({
  visible,
  newMessageCount,
  glassTint,
  reducedMotion,
  onPress,
}: {
  visible: boolean;
  newMessageCount: number;
  glassTint: "light" | "dark";
  reducedMotion: boolean;
  onPress: () => void;
}) {
  const { skin, ui } = useSkin();
  const [rendered, setRendered] = useState(visible);
  const anim = useRef(new Animated.Value(visible ? 1 : 0)).current;

  useEffect(() => {
    const native = Platform.OS !== "web";
    if (visible) {
      setRendered(true);
      anim.stopAnimation();
      if (reducedMotion) {
        anim.setValue(1);
        return;
      }
      Animated.timing(anim, {
        toValue: 1,
        duration: 200,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: native,
      }).start();
    } else if (rendered) {
      anim.stopAnimation();
      if (reducedMotion) {
        anim.setValue(0);
        setRendered(false);
        return;
      }
      Animated.timing(anim, {
        toValue: 0,
        duration: 180,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: native,
      }).start(({ finished }) => {
        if (finished) setRendered(false);
      });
    }
  }, [anim, reducedMotion, rendered, visible]);

  if (!rendered) return null;

  const hasUnread = newMessageCount > 0;
  const silverRim = skin.isDark ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.88)";

  return (
    <Animated.View
      pointerEvents={visible ? "box-none" : "none"}
      style={[
        returnPillStyles.wrap,
        {
          opacity: anim,
          transform: [
            {
              translateY: reducedMotion
                ? 0
                : anim.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }),
            },
          ],
        },
      ]}
    >
      <PressableScale
        variant="capsule"
        haptic="none"
        accessibilityRole="button"
        accessibilityLabel={hasUnread ? `${newMessageCount} 条新消息，回到最新` : "回到底部"}
        onPress={onPress}
        style={[
          returnPillStyles.pill,
          SOFT_SURFACE_SHADOW,
          { shadowColor: ui.shadow, borderColor: silverRim },
          !hasUnread && returnPillStyles.compactCircle,
        ]}
        contentStyle={[
          returnPillStyles.inner,
          hasUnread ? opticalCapsulePadding("leadingIcon", 13) : returnPillStyles.compactInner,
        ]}
      >
        <LiquidGlassSurface glass tint={glassTint} variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
        <Ionicons name="arrow-down" size={17} color={ui.accentInk} />
        {hasUnread ? (
          <Text accessibilityLiveRegion="polite" style={[returnPillStyles.label, { color: ui.ink }]}>
            {newMessageCount} 条新消息
          </Text>
        ) : null}
      </PressableScale>
    </Animated.View>
  );
}

const returnPillStyles = StyleSheet.create({
  wrap: {
    position: "absolute",
    right: 16,
    bottom: 12,
    zIndex: 14,
  },
  pill: {
    borderRadius: RADIUS.pill,
    borderWidth: 0.5,
    overflow: "hidden",
  },
  compactCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
  },
  inner: {
    minHeight: 40,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
  },
  compactInner: {
    width: 40,
    height: 40,
    paddingHorizontal: 0,
  },
  label: {
    fontSize: 12.5,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
});
