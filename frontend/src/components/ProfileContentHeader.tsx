import { StyleSheet, Text } from "react-native";
import { LiquidSegmentedControl } from "./LiquidSegmentedControl";
import { CHROME } from "../theme/layoutTokens";
import { useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";

const PERSONAL_TABS = [
  { key: "posts", label: "动态" },
  { key: "bookmarks", label: "收藏" },
  { key: "likes", label: "赞过" },
] as const;

export type ProfileContentTab = typeof PERSONAL_TABS[number]["key"];

type ProfileContentHeaderProps =
  | { kind: "public" }
  | { kind: "personal"; selected: ProfileContentTab; onSelect: (tab: ProfileContentTab) => void };

export function ProfileContentHeader(props: ProfileContentHeaderProps) {
  const styles = useThemedStyles(createStyles);
  return props.kind === "personal"
    ? <LiquidSegmentedControl items={PERSONAL_TABS} selected={props.selected} onSelect={props.onSelect} />
    : <Text accessibilityRole="header" style={styles.title}>{PERSONAL_TABS[0].label}</Text>;
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  title: {
    paddingHorizontal: CHROME.screenInset,
    paddingVertical: CHROME.gridGap,
    color: ui.ink,
    fontSize: 15,
    fontWeight: "600",
  },
});
