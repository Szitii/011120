import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { useSkin } from "../theme/SkinProvider";

const BADGE_HEIGHT = 18;

export function UnreadCountBadge({ count, style }: { count: number; style?: StyleProp<ViewStyle> }) {
  const { ui } = useSkin();
  if (count <= 0) return null;
  return <View accessible={false} pointerEvents="none"
    style={[styles.pill, { backgroundColor: ui.danger }, style]}>
    <Text accessible={false} allowFontScaling={false} style={[styles.text, { color: ui.white }]}>
      {count > 99 ? "99+" : count}
    </Text>
  </View>;
}

const styles = StyleSheet.create({
  pill: {
    minWidth: BADGE_HEIGHT, minHeight: BADGE_HEIGHT, borderRadius: BADGE_HEIGHT / 2,
    paddingHorizontal: 5, alignItems: "center", justifyContent: "center",
  },
  text: { fontSize: 10.5, fontWeight: "700", fontVariant: ["tabular-nums"], includeFontPadding: false },
});
