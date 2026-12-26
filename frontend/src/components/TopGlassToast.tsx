import React, { useEffect, useRef } from "react";
import { AccessibilityInfo, Animated, Easing, Platform, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useSkin } from "../theme/SkinProvider";
import { RADIUS } from "../theme/layoutTokens";
import { noticeTime } from "../theme/interaction";
import { MOTION_SPRING, useReducedMotion } from "../theme/motionTokens";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import { opticalCapsulePadding } from "./OpticalCapsule";

/**
 * 顶部悬浮灵动岛迷你玻璃轻提示（自动微浮淡出，字多停得久，零新增颜色）
 */
export function TopGlassToast({
  message,
  icon = "alert-circle-outline",
  topOffset = 12,
  onHide,
}: {
  message?: string;
  icon?: React.ComponentProps<typeof Ionicons>["name"];
  topOffset?: number;
  onHide?: () => void;
}) {
  const { skin, ui } = useSkin();
  const reducedMotion = useReducedMotion();
  const anim = useRef(new Animated.Value(0)).current;
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Most callers pass a new function each time they draw: that is no reason to start the time over.
  const hide = useRef(onHide);
  hide.current = onHide;

  // It is gone in two seconds. A browser reads it out by its role, a phone has to be told; queued, so that the button just pressed is not in its way.
  useEffect(() => {
    if (message && Platform.OS !== "web") AccessibilityInfo.announceForAccessibilityWithOptions(message, { queue: true });
  }, [message]);

  useEffect(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    if (!message) {
      anim.setValue(0);
      return;
    }
    const native = Platform.OS !== "web";
    anim.stopAnimation();
    if (reducedMotion) {
      anim.setValue(1);
    } else {
      anim.setValue(0);
      Animated.spring(anim, {
        toValue: 1,
        ...MOTION_SPRING.snappy,
        useNativeDriver: native,
      }).start();
    }

    timerRef.current = setTimeout(() => {
      if (reducedMotion) {
        anim.setValue(0);
        hide.current?.();
        return;
      }
      Animated.timing(anim, {
        toValue: 0,
        duration: 220,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: native,
      }).start(({ finished }) => {
        if (finished) hide.current?.();
      });
    }, noticeTime(message));

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [anim, message, reducedMotion]);

  if (!message) return null;

  const silverRim = skin.isDark ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.88)";

  return (
    <Animated.View
      pointerEvents="none"
      role={Platform.OS === "web" ? "alert" : undefined}
      style={[
        styles.wrap,
        {
          top: topOffset,
          opacity: anim,
          transform: [
            {
              translateY: reducedMotion
                ? 0
                : anim.interpolate({ inputRange: [0, 1], outputRange: [-12, 0] }),
            },
          ],
        },
      ]}
    >
      <View
        style={[
          styles.pill,
          { borderColor: silverRim },
          opticalCapsulePadding("leadingIcon", 12),
        ]}
      >
        <LiquidGlassSurface glass variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
        <Ionicons aria-hidden name={icon} size={14} color={ui.accentInk} />
        <Text style={[styles.text, { color: ui.ink }]} numberOfLines={4}>
          {message}
        </Text>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: "absolute",
    top: 12,
    left: 20,
    right: 20,
    alignItems: "center",
    zIndex: 95,
  },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
    borderWidth: 0.5,
    overflow: "hidden",
    maxWidth: 340,
  },
  text: {
    fontSize: 12.5,
    fontWeight: "600",
    flexShrink: 1,
  },
});
