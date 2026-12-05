import { useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo, Animated, Modal, PanResponder, Platform, Pressable,
  SafeAreaView, ScrollView, StyleSheet, Text, View, type ViewStyle,
} from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { LinearGradient } from "expo-linear-gradient";
import type { Badge } from "../../../contracts/chat";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { CHROME, RADIUS } from "../theme/layoutTokens";
import { motionTokens } from "../theme/motionTokens";
import { BADGE_MATERIAL, type UiPalette } from "../theme/skinTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";

const MEDAL_SIZE = 128;
const DISPLAY_SIZE = 52;
const MAX_TILT = 12;
const PERSPECTIVE = 620;
const WEB_TOUCH = { touchAction: "none" } as ViewStyle;
const USE_NATIVE_DRIVER = Platform.OS !== "web";

const BADGE_ICONS = {
  together_7: "calendar-outline", together_30: "calendar-outline", together_100: "calendar-outline",
  together_365: "calendar-outline", married: "heart-outline", diary_1: "book-outline", diary_10: "book-outline",
  memories_50: "bookmark-outline", post_1: "chatbubble-outline", likes_100: "thumbs-up-outline",
} as const;

export function badgeDate(earnedAt: string | null, compact = false) {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:T|$)/.exec(earnedAt ?? "");
  if (!match) return "";
  const [, year, month, day] = match;
  return compact ? `${year.slice(-2)}.${month}` : `${year} 年 ${Number(month)} 月 ${Number(day)} 日`;
}

export function Medallion({ item, large = false, sheen }: {
  item: Badge;
  large?: boolean;
  sheen?: { x: Animated.AnimatedInterpolation<number>; y: Animated.AnimatedInterpolation<number> };
}) {
  const { skin } = useSkin();
  const tones = BADGE_MATERIAL[skin.isDark ? "dark" : "light"];
  const size = large ? MEDAL_SIZE : DISPLAY_SIZE;
  const shape = { width: size, height: size, borderRadius: size / 2 };
  if (!item.earnedAt) {
    return <View pointerEvents="none" style={[styles.slot, shape, {
      backgroundColor: tones.slot, borderColor: tones.slotRim, borderTopColor: tones.rim,
    }]} />;
  }

  const icon = BADGE_ICONS[item.id as keyof typeof BADGE_ICONS] ?? "ribbon-outline";
  return (
    <View pointerEvents="none" style={[styles.medal, shape, {
      backgroundColor: tones.rim, borderColor: tones.rim, borderTopColor: tones.highlight,
    }]}>
      <View style={[styles.face, { borderColor: tones.highlight, borderBottomColor: tones.ring }]}>
        <LinearGradient colors={tones.face} start={{ x: 0.25, y: 0 }} end={{ x: 0.75, y: 1 }}
          style={StyleSheet.absoluteFill} />
        <View style={[styles.engraving, { borderColor: tones.ring, borderBottomColor: tones.highlight }]} />
        <Ionicons name={icon} size={large ? 48 : 22} color={tones.engraving} />
        {sheen && (
          <Animated.View style={[styles.beam, {
            transform: [{ translateX: sheen.x }, { translateY: sheen.y }, { rotate: "-32deg" }],
          }]}>
            <LinearGradient colors={BADGE_MATERIAL.sheen} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }}
              style={StyleSheet.absoluteFill} />
          </Animated.View>
        )}
      </View>
    </View>
  );
}

export function BadgeInspector({ badge, onClose }: { badge: Badge; onClose: () => void }) {
  const { ui } = useSkin();
  const s = useThemedStyles(createStyles);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [tilt] = useState(() => new Animated.ValueXY());
  const origin = useRef({ x: 0, y: 0 });
  const returnMotion = useRef<Animated.CompositeAnimation | undefined>(undefined);

  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled().then(value => { if (active) setReduceMotion(value); }).catch(() => {});
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduceMotion);
    return () => {
      active = false;
      subscription?.remove();
      returnMotion.current?.stop();
    };
  }, []);

  const responder = useMemo(() => {
    const clamp = (value: number) => Math.max(-1, Math.min(1, value));
    const settle = () => {
      const animation = Animated.spring(tilt, {
        toValue: { x: 0, y: 0 }, ...motionTokens.cardSpring, useNativeDriver: USE_NATIVE_DRIVER,
      });
      returnMotion.current = animation;
      animation.start();
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => !reduceMotion,
      onPanResponderGrant: ({ nativeEvent }) => {
        returnMotion.current?.stop();
        origin.current = {
          x: (nativeEvent.locationX - MEDAL_SIZE / 2) / (MEDAL_SIZE / 2),
          y: (nativeEvent.locationY - MEDAL_SIZE / 2) / (MEDAL_SIZE / 2),
        };
        tilt.setValue({ x: clamp(origin.current.x), y: clamp(origin.current.y) });
      },
      onPanResponderMove: (_event, { dx, dy }) => tilt.setValue({
        x: clamp(origin.current.x + dx / (MEDAL_SIZE / 2)),
        y: clamp(origin.current.y + dy / (MEDAL_SIZE / 2)),
      }),
      onPanResponderRelease: settle,
      onPanResponderTerminate: settle,
    });
  }, [reduceMotion, tilt]);

  const rotateX = tilt.y.interpolate({ inputRange: [-1, 1], outputRange: [`${MAX_TILT}deg`, `-${MAX_TILT}deg`], extrapolate: "clamp" });
  const rotateY = tilt.x.interpolate({ inputRange: [-1, 1], outputRange: [`-${MAX_TILT}deg`, `${MAX_TILT}deg`], extrapolate: "clamp" });
  const sheenX = tilt.x.interpolate({ inputRange: [-1, 0, 1], outputRange: [38, -76, -108], extrapolate: "clamp" });
  const sheenY = tilt.y.interpolate({ inputRange: [-1, 1], outputRange: [-25, 25], extrapolate: "clamp" });
  const date = badgeDate(badge.earnedAt);
  const description = badge.description.trim().match(/^.*?(?:[。！？!?]+|\.(?=\s|$)|$)/m)?.[0];

  return (
    <Modal visible transparent animationType={reduceMotion ? "none" : "fade"} onRequestClose={onClose}>
      <SafeAreaView style={s.backdrop}>
        <Pressable accessible={false} onPress={onClose} style={StyleSheet.absoluteFill} />
        <View accessibilityViewIsModal style={s.card}>
          <LiquidGlassSurface glass variant="popover" borderRadius={RADIUS.roomFrame} style={StyleSheet.absoluteFill} />
          <ScrollView style={s.scroll} contentContainerStyle={s.content} bounces={false}>
            <View {...responder.panHandlers} style={[s.gesture, Platform.OS === "web" && WEB_TOUCH]}>
              <Animated.View pointerEvents="none" style={!reduceMotion
                ? { transform: [{ perspective: PERSPECTIVE }, { rotateX }, { rotateY }] } : undefined}>
                <Medallion item={badge} large sheen={reduceMotion ? undefined : { x: sheenX, y: sheenY }} />
              </Animated.View>
            </View>
            <Text accessibilityRole="header" style={s.title}>{badge.title}</Text>
            {!!date && <Text style={s.date}>{date}</Text>}
            {!!description && <Text style={s.description}>{description}</Text>}
          </ScrollView>
          <Pressable accessibilityRole="button" accessibilityLabel="关闭纪念章鉴赏" onPress={onClose} style={s.close}>
            <LiquidGlassSurface glass style={StyleSheet.absoluteFill} />
            <Ionicons name="close" size={22} color={ui.ink} />
          </Pressable>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  medal: { borderWidth: 1, padding: 2, paddingBottom: 4 },
  face: {
    flex: 1, borderRadius: RADIUS.pill, overflow: "hidden",
    borderWidth: Math.max(0.5, StyleSheet.hairlineWidth), alignItems: "center", justifyContent: "center",
  },
  engraving: { position: "absolute", inset: "10%", borderRadius: RADIUS.pill, borderWidth: StyleSheet.hairlineWidth },
  slot: { borderWidth: 1, borderStyle: "dashed" },
  beam: { position: "absolute", width: 46, top: -MEDAL_SIZE / 2, bottom: -MEDAL_SIZE / 2 },
});

const createStyles = (ui: UiPalette) => StyleSheet.create({
  backdrop: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: ui.scrim },
  card: { width: "90%", maxWidth: 380, maxHeight: "90%", flexShrink: 1, borderRadius: RADIUS.roomFrame },
  scroll: { width: "100%", flexShrink: 1 },
  content: { alignItems: "center", paddingHorizontal: CHROME.screenInset, paddingTop: 56, paddingBottom: 24, gap: 8 },
  gesture: { width: MEDAL_SIZE, height: MEDAL_SIZE, marginBottom: 10 },
  close: {
    position: "absolute", top: 10, right: 10, width: 44, height: 44,
    alignItems: "center", justifyContent: "center",
  },
  title: { fontSize: 20, fontWeight: "700", color: ui.ink, textAlign: "center" },
  date: { fontSize: 12, color: ui.muted, textAlign: "center" },
  description: { fontSize: 14, lineHeight: 21, color: ui.ink, textAlign: "center" },
});
