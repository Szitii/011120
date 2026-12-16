import { StyleSheet, Text, View } from "react-native";
import { PressableScale } from "./PressableScale";
import { CHROME } from "../theme/layoutTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";

const PERSONAL_TABS = [
  { key: "posts", label: "我的动态" },
  { key: "bookmarks", label: "收藏" },
  { key: "likes", label: "我赞过的" },
] as const;

export type ProfileContentTab = typeof PERSONAL_TABS[number]["key"];

type ProfileContentHeaderProps =
  | { kind: "public" }
  | { kind: "personal"; selected: ProfileContentTab; onSelect: (tab: ProfileContentTab) => void };

export function ProfileContentHeader(props: ProfileContentHeaderProps) {
  const { ui } = useSkin();
  const styles = useThemedStyles(createStyles);
  if (props.kind !== "personal") {
    return <Text accessibilityRole="header" style={styles.title}>动态</Text>;
  }
  return (
    <View accessibilityRole="tablist" style={styles.tabBar}>
      {PERSONAL_TABS.map(tab => {
        const active = props.selected === tab.key;
        return (
          <PressableScale
            key={tab.key}
            haptic={active ? "none" : "selection"}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            onPress={() => props.onSelect(tab.key)}
            style={styles.tab}
            contentStyle={styles.tabInner}
          >
            <Text
              numberOfLines={1}
              style={[
                styles.tabLabel,
                { color: active ? ui.accentInk : ui.muted, fontWeight: active ? "700" : "500" },
              ]}
            >
              {tab.label}
            </Text>
            <View style={[styles.tabBarLine, { backgroundColor: active ? ui.accentInk : "transparent" }]} />
          </PressableScale>
        );
      })}
    </View>
  );
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  title: {
    paddingHorizontal: CHROME.screenInset,
    paddingVertical: CHROME.gridGap,
    color: ui.ink,
    fontSize: 15,
    fontWeight: "600",
  },
  tabBar: {
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: ui.line,
  },
  tab: {
    flex: 1,
    minHeight: 42,
    justifyContent: "center",
  },
  tabInner: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: 42,
    position: "relative",
  },
  tabLabel: {
    fontSize: 14.5,
  },
  tabBarLine: {
    position: "absolute",
    bottom: 0,
    height: 2,
    width: 22,
    borderRadius: 1,
  },
});
