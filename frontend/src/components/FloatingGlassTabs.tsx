import { StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import { LiquidSegmentedControl } from "./LiquidSegmentedControl";
import { ProgressiveBlurEdge } from "./ProgressiveBlurEdge";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import { CHROME, RADIUS } from "../theme/layoutTokens";
import { ROOT_TABS, type RootTab } from "../state/navigation";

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
  myBadge = 0,
  showEdgeFade = true,
}: {
  bottomInset: number;
  clearance: number;
  onHeight: (height: number) => void;
  current: RootTab;
  unread?: number;
  myBadge?: number;
  showEdgeFade?: boolean;
  onSelect: (tab: RootTab) => void;
}) {
  const { skin, ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  const badges = { world: 0, home: 0, messages: unread, my: myBadge };
  const tabs = ROOT_TABS.map(key => ({
    key,
    label: TAB_ITEMS[key].label,
    accessibilityHint: badges[key] ? `${badges[key]} 条未读` : undefined,
  }));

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
        <LiquidGlassSurface
          glass
          variant="chrome"
          borderRadius={RADIUS.chip}
          style={[
            styles.dock,
            {
              borderWidth: 0.5,
              borderColor: skin.isDark ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.72)",
            },
          ]}
        >
          <LiquidSegmentedControl items={tabs} selected={current} onSelect={onSelect} subtleRim gap={5} tabStyle={styles.tab}
            renderContent={(key, active) => {
              const item = TAB_ITEMS[key];
              const color = active ? skin.colors.tabActive : ui.secondaryIcon;
              const count = badges[key];
              return <>
                <View style={styles.iconBox}>
                  <Ionicons name={active ? item.activeIcon : item.icon} size={18} color={color} />
                  {count > 0 && (
                    <Text style={[styles.badge, { color: ui.white, backgroundColor: ui.danger }]}>
                      {count > 99 ? "99+" : count}
                    </Text>
                  )}
                </View>
                <Text style={[styles.label, { color, fontWeight: active ? "700" : "600" }]}>{item.label}</Text>
              </>;
            }} />
        </LiquidGlassSurface>
      </View>
    </>
  );
}

const createStyles = () => StyleSheet.create({
  blurEdge: { zIndex: 25 },
  iconBox: {
    position: "relative",
    width: 24,
    height: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  badge: {
    position: "absolute",
    top: -4,
    right: -10,
    minWidth: 16,
    textAlign: "center",
    borderRadius: RADIUS.chip,
    overflow: "hidden",
    paddingHorizontal: 4,
    fontSize: 10,
    fontWeight: "700",
  },
  wrapper: { position: "absolute", zIndex: 30 },
  dock: { padding: 5 },
  tab: { minHeight: 50 },
  label: { fontSize: 10.5, marginTop: 2 },
});
