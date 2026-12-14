import { StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import { LiquidSegmentedControl } from "./LiquidSegmentedControl";
import { ProgressiveBlurEdge } from "./ProgressiveBlurEdge";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import { CHROME, RADIUS } from "../theme/layoutTokens";
import { ROOT_TABS, type RootTab } from "../state/navigation";
import type { TabBadgeState } from "../state/badges";

const TAB_ITEMS = {
  world: { label: "社区", icon: "people-outline", activeIcon: "people" },
  home: { label: "小家", icon: "home-outline", activeIcon: "home" },
  messages: { label: "消息", icon: "chatbubbles-outline", activeIcon: "chatbubbles" },
  my: { label: "我的", icon: "person-outline", activeIcon: "person" },
} as const;

export function FloatingGlassTabs({
  bottomInset,
  clearance,
  onHeight,
  current,
  onSelect,
  unread = 0,
  messagesBadge,
  myBadge = 0,
  showEdgeFade = true,
}: {
  bottomInset: number;
  clearance: number;
  onHeight: (height: number) => void;
  current: RootTab;
  unread?: number;
  messagesBadge?: TabBadgeState;
  myBadge?: number;
  showEdgeFade?: boolean;
  onSelect: (tab: RootTab) => void;
}) {
  const { skin, ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  const resolvedMessagesBadge: TabBadgeState = messagesBadge ?? (unread > 0 ? { kind: "count", count: unread } : { kind: "none" });
  const badges: Record<RootTab, TabBadgeState> = {
    world: { kind: "none" },
    home: { kind: "none" },
    messages: resolvedMessagesBadge,
    my: myBadge > 0 ? { kind: "count", count: myBadge } : { kind: "none" },
  };
  const tabs = ROOT_TABS.map(key => {
    const badge = badges[key];
    return {
      key,
      label: TAB_ITEMS[key].label,
      accessibilityHint: badge.kind === "count" ? `${badge.count} 条未读` : badge.kind === "dot" ? "有未读通知" : undefined,
    };
  });

  return (
    <>
      {showEdgeFade && (
        <ProgressiveBlurEdge
          edge="bottom"
          height={clearance + bottomInset + CHROME.sectionGap * 2}
          opaqueBottom={clearance + bottomInset - CHROME.sectionGap}
          style={[styles.blurEdge, { bottom: -bottomInset }]}
        />
      )}
      <View
        onLayout={event => onHeight(event.nativeEvent.layout.height)}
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
        <View
          style={[
            styles.dock,
            {
              borderWidth: 0.5,
              borderColor: skin.isDark ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.72)",
            },
          ]}
        >
          <LiquidGlassSurface
            glass
            variant="chrome"
            borderRadius={RADIUS.chip}
            style={StyleSheet.absoluteFill}
          />
          <LiquidSegmentedControl items={tabs} selected={current} onSelect={onSelect} subtleRim gap={5} tabStyle={styles.tab}
            renderContent={(key, active) => {
              const item = TAB_ITEMS[key];
              const color = active ? skin.colors.tabActive : ui.secondaryIcon;
              const badge = badges[key];
              const badgeLabel = badge.kind === "count" ? (badge.count > 99 ? "99+" : String(badge.count)) : "";
              const badgeOffset = badgeLabel.length > 2 ? -13 : badgeLabel.length === 2 ? -10 : -8;
              return <>
                <View style={styles.iconBox}>
                  <Ionicons name={active ? item.activeIcon : item.icon} size={18} color={color} />
                  {badge.kind === "count" && (
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.badge,
                        { right: badgeOffset, color: ui.white, backgroundColor: ui.danger },
                      ]}
                    >
                      {badgeLabel}
                    </Text>
                  )}
                  {badge.kind === "dot" && (
                    <View style={[styles.dotBadge, { backgroundColor: ui.danger }]} />
                  )}
                </View>
                <Text style={[styles.label, { color, fontWeight: active ? "700" : "600" }]}>{item.label}</Text>
              </>;
            }} />
        </View>
      </View>
    </>
  );
}

const createStyles = () => StyleSheet.create({
  blurEdge: { zIndex: 25 },
  iconBox: {
    position: "relative",
    width: 26,
    height: 24,
    paddingTop: 2,
    alignItems: "center",
    justifyContent: "center",
    overflow: "visible",
  },
  badge: {
    position: "absolute",
    top: -2,
    minWidth: 16,
    height: 16,
    lineHeight: 16,
    textAlign: "center",
    borderRadius: 8,
    overflow: "hidden",
    paddingHorizontal: 4,
    fontSize: 10,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  dotBadge: {
    position: "absolute",
    top: 0,
    right: -2,
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  wrapper: { position: "absolute", zIndex: 30 },
  dock: { padding: 5, borderRadius: RADIUS.chip, overflow: "visible" },
  tab: { minHeight: 54 },
  label: { fontSize: 10.5, marginTop: 2 },
});
