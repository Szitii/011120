import { useMemo, useState, type ReactNode } from "react";
import { Animated, Platform, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { RADIUS } from "../theme/layoutTokens";
import { useElasticMotion } from "../theme/motionTokens";
import { GLASS_MATERIAL } from "../theme/skinTokens";
import { useSkin } from "../theme/SkinProvider";
import { GlassRim } from "./LiquidGlassSurface";
import { PressableScale } from "./PressableScale";
import { SpecularSweep } from "./SpecularSweep";

type Segment<Key extends string> = {
  key: Key;
  label: string;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  adornment?: ReactNode;
};

const INDICATOR_INSET = 3;

export function LiquidSegmentedControl<Key extends string>({
  items, selected, onSelect, renderContent, style, tabStyle, gap = 4, disabled = false, subtleRim = false, prominent = false,
}: {
  items: readonly Segment<Key>[];
  selected: Key;
  onSelect: (key: Key) => void;
  renderContent?: (key: Key, active: boolean, color: string) => ReactNode;
  style?: StyleProp<ViewStyle>;
  tabStyle?: StyleProp<ViewStyle>;
  gap?: number;
  disabled?: boolean;
  subtleRim?: boolean;
  prominent?: boolean;
}) {
  const { skin, ui } = useSkin();
  const [width, setWidth] = useState(0);
  const selectedIndex = items.findIndex(item => item.key === selected);
  const { position, scaleX, scaleY } = useElasticMotion(Math.max(0, selectedIndex), "segmented");
  const count = items.length;
  const cellWidth = count > 0 ? (width - gap * (count - 1)) / count : 0;
  const last = Math.max(1, count - 1);
  const translateX = position.interpolate({
    inputRange: [0, last], outputRange: [0, last * (cellWidth + gap)], extrapolate: "clamp",
  });
  const indicatorRim = useMemo(() => subtleRim
    ? skin.glass.rimStops.map(([offset, color, alpha]) => [offset, color, alpha * 0.38] as const)
    : skin.glass.rimStops, [skin.glass.rimStops, subtleRim]);
  const shadow = GLASS_MATERIAL.floatingShadow[skin.isDark ? "dark" : "light"];

  return (
    <View accessibilityRole="tablist" onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
      style={[styles.row, { gap }, style]}>
      {selectedIndex >= 0 && cellWidth > 2 * INDICATOR_INSET && (
        <Animated.View pointerEvents="none" style={[styles.indicator, {
          width: cellWidth - 2 * INDICATOR_INSET,
          backgroundColor: prominent ? ui.accent : skin.glass.activePillFill,
          boxShadow: `0px 2px 8px -2px ${shadow}`,
          transform: [{ translateX }, { scaleX }, { scaleY }],
        }]}>
          <GlassRim stops={indicatorRim} />
          <SpecularSweep triggerKey={selected} borderRadius={RADIUS.chip} strength={0.58} />
        </Animated.View>
      )}
      {items.map(item => {
        const active = item.key === selected;
        const color = active ? (prominent ? ui.onAccent : ui.accentInk) : prominent ? ui.ink : ui.muted;
        return (
          <PressableScale key={item.key} accessibilityRole="tab"
            accessibilityLabel={item.accessibilityLabel ?? item.label} accessibilityHint={item.accessibilityHint}
            accessibilityState={{ selected: active, disabled }} aria-selected={active}
            haptic={active ? "none" : "selection"} disabled={disabled} onPress={() => onSelect(item.key)}
            style={[styles.tab, tabStyle, Platform.OS === "web" && { outlineColor: ui.secondaryIcon }]}
            contentStyle={styles.tabContent}>
            {renderContent ? renderContent(item.key, active, color) : (
              <Text numberOfLines={2} style={[styles.label, { color, fontWeight: active ? "700" : "600" }]}>
                {item.label}
              </Text>
            )}
            {item.adornment}
          </PressableScale>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", backgroundColor: "transparent" },
  indicator: {
    position: "absolute", left: INDICATOR_INSET, top: 0, bottom: 0, borderRadius: RADIUS.chip,
  },
  tab: { backgroundColor: "transparent", flex: 1, minWidth: 0, minHeight: 44, justifyContent: "center", borderRadius: RADIUS.chip },
  tabContent: { flex: 1, alignItems: "center", justifyContent: "center", minWidth: 0 },
  label: { fontSize: 13, textAlign: "center", flexShrink: 1, paddingVertical: 4 },
});
