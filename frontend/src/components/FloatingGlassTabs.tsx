import { useEffect, useRef } from "react";
import { Animated, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import { PressableScale } from "./PressableScale";
import { ProgressiveBlurEdge } from "./ProgressiveBlurEdge";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import { CHROME, RADIUS } from "../theme/layoutTokens";
import { animateWithMotion, useReducedMotion } from "../theme/motionTokens";
import { ROOT_TABS, type RootTab } from "../state/navigation";

export function FloatingGlassTabs({
  current,
  onSelect,
  unread = 0,
  myBadge = 0,
  showEdgeFade = true,
}: {
  current: RootTab;
  unread?: number;
  myBadge?: number;
  showEdgeFade?: boolean;
  onSelect: (tab: RootTab) => void;
}) {
  const { skin, ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  const reducedMotion = useReducedMotion();
  const pulse = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (reducedMotion) {
      pulse.setValue(1);
      return;
    }
    pulse.setValue(0.92);
    animateWithMotion(pulse, 1, "smooth", false).start();
  }, [current, pulse, reducedMotion]);

  const items: Record<RootTab, {
    label: string;
    icon: keyof typeof Ionicons.glyphMap;
    activeIcon: keyof typeof Ionicons.glyphMap;
  }> = {
    world: { label: "社区", icon: "people-outline", activeIcon: "people" },
    home: { label: "小家", icon: "home-outline", activeIcon: "home" },
    messages: { label: "消息", icon: "chatbubbles-outline", activeIcon: "chatbubbles" },
    my: { label: "我的", icon: "person-outline", activeIcon: "person" },
  };

  return (
    <>
      {showEdgeFade && (
        <ProgressiveBlurEdge edge="bottom" height={CHROME.scrollBottomClearance} style={styles.blurEdge} />
      )}
      <View
        pointerEvents="box-none"
        style={[
          styles.wrapper,
          {
            left: CHROME.screenInset,
            right: CHROME.screenInset,
            bottom: CHROME.floatingDockBottom,
          },
        ]}
      >
        <LiquidGlassSurface glass variant="chrome" borderRadius={RADIUS.chip}>
          <View style={styles.row}>
            {ROOT_TABS.map((key) => {
              const item = items[key];
              const active = current === key;
              const color = active ? skin.colors.tabActive : skin.colors.tabInactive;
              const count = key === "messages" ? unread : key === "my" ? myBadge : 0;
              return (
                <PressableScale
                  key={key}
                  haptic="selection"
                  accessibilityRole="tab"
                  accessibilityLabel={item.label}
                  accessibilityHint={count ? `${count} 条未读` : undefined}
                  accessibilityState={{ selected: active }}
                  onPress={() => onSelect(key)}
                  style={[
                    styles.tab,
                    active && styles.activeLens,
                    active && {
                      backgroundColor: skin.glass.activePillFill,
                      borderColor: skin.glass.border,
                      shadowColor: skin.colors.accent,
                    },
                  ]}
                  contentStyle={styles.tabInner}
                >
                  <Animated.View style={[styles.tabInner, active && !reducedMotion && { transform: [{ scale: pulse }] }]}>
                    <Ionicons name={active ? item.activeIcon : item.icon} size={18} color={color} />
                    {count > 0 && (
                      <Text style={[styles.badge, key === "my" ? { color: ui.white, backgroundColor: ui.danger } : { color: ui.accentInk, backgroundColor: ui.accentWash }]}>
                        {count > 99 ? "99+" : count}
                      </Text>
                    )}
                    <Text style={[styles.label, { color, fontWeight: active ? "700" : "500" }]}>
                      {item.label}
                    </Text>
                  </Animated.View>
                </PressableScale>
              );
            })}
          </View>
        </LiquidGlassSurface>
      </View>
    </>
  );
}

const createStyles = () => StyleSheet.create({
  blurEdge: { zIndex: 25 },
  badge: {
    position: "absolute",
    top: -3,
    right: -13,
    borderRadius: RADIUS.chip,
    overflow: "hidden",
    paddingHorizontal: 5,
    fontSize: 10,
    fontWeight: "700",
  },
  wrapper: { position: "absolute", zIndex: 30 },
  row: { flexDirection: "row", alignItems: "center", padding: 5, gap: 5 },
  tab: {
    flex: 1,
    minHeight: 50,
    borderRadius: RADIUS.chip,
    alignItems: "center",
    justifyContent: "center",
  },
  activeLens: {
    borderWidth: StyleSheet.hairlineWidth,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.16,
    shadowRadius: 8,
    elevation: 2,
  },
  tabInner: {
    alignItems: "center",
    justifyContent: "center",
  },
  label: { fontSize: 10.5, marginTop: 2 },
});
