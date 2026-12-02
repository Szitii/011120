import { StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import { ElasticTabs } from "./ElasticTabs";
import { PressableScale } from "./PressableScale";
import { ProgressiveBlurEdge } from "./ProgressiveBlurEdge";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import { CHROME, RADIUS } from "../theme/layoutTokens";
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
        <LiquidGlassSurface glass variant="chrome" borderRadius={RADIUS.chip} style={styles.dock}>
          <ElasticTabs index={ROOT_TABS.indexOf(current)} count={ROOT_TABS.length} gap={5}>
            {ROOT_TABS.map((key) => {
              const item = items[key];
              const active = current === key;
              const color = active ? skin.colors.tabActive : skin.colors.tabInactive;
              const count = key === "messages" ? unread : key === "my" ? myBadge : 0;
              return (
                <PressableScale
                  key={key}
                  haptic={active ? "none" : "selection"}
                  accessibilityRole="tab"
                  accessibilityLabel={item.label}
                  accessibilityHint={count ? `${count} 条未读` : undefined}
                  accessibilityState={{ selected: active }}
                  onPress={() => onSelect(key)}
                  style={styles.tab}
                  contentStyle={styles.tabInner}
                >
                  <Ionicons name={active ? item.activeIcon : item.icon} size={18} color={color} />
                  {count > 0 && (
                    <Text style={[styles.badge, key === "my" ? { color: ui.white, backgroundColor: ui.danger } : { color: ui.accentInk, backgroundColor: ui.accentWash }]}>
                      {count > 99 ? "99+" : count}
                    </Text>
                  )}
                  <Text style={[styles.label, { color, fontWeight: active ? "700" : "500" }]}>
                    {item.label}
                  </Text>
                </PressableScale>
              );
            })}
          </ElasticTabs>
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
  dock: { padding: 5 },
  tab: {
    flex: 1,
    minWidth: 0,
    minHeight: 50,
    borderRadius: RADIUS.chip,
    alignItems: "center",
    justifyContent: "center",
  },
  tabInner: {
    alignItems: "center",
    justifyContent: "center",
  },
  label: { fontSize: 10.5, marginTop: 2 },
});
